// Ripristina lo stacked verde/rosso delle unità di offerta e sostituisce
// il waterfall ambiguo con la scomposizione delle due durate medie.
// Anteprima offline: node quicksight/final-chart-corrections-20261218.mjs --offline
// Pubblicazione: node quicksight/final-chart-corrections-20261218.mjs --publish
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const run = promisify(execFile);
const offline = process.argv.includes('--offline');
const publish = process.argv.includes('--publish');
assert(!(offline && publish));
const selected = ['strutture', 'autorizzazione'];
const viewIndex = process.argv.indexOf('--view');
const onlyView = viewIndex < 0 ? null : process.argv[viewIndex + 1];
assert(!onlyView || selected.includes(onlyView), `Vista non valida: ${onlyView}`);

const col = (dataset, name) => ({ DataSetIdentifier: dataset, ColumnName: name });
const cat = (dataset, name, id) => ({ CategoricalDimensionField: {
  FieldId: id, Column: col(dataset, name) } });
const num = (dataset, name, id, aggregate) => ({ NumericalMeasureField: {
  FieldId: id, Column: col(dataset, name),
  AggregationFunction: { SimpleNumericalAggregation: aggregate }
} });
const plain = text => ({ Visibility: 'VISIBLE', FormatText: { PlainText: text } });
const axis = (field, label) => ({ Visibility: 'VISIBLE', AxisLabelOptions: [{
  ApplyTo: { Column: Object.values(field)[0].Column, FieldId: Object.values(field)[0].FieldId },
  CustomLabel: label
}] });
const visualId = visual => Object.values(visual)[0].VisualId;

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(config.awsCliPath || 'aws', [
      'quicksight', operation, ...args, '--region', config.region || 'eu-central-1',
      '--profile', config.awsProfile, '--output', 'json'
    ], { windowsHide: true, maxBuffer: 24 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' } });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}
function replace(definition, id, replacement) {
  const sheet = definition.Sheets[1];
  const index = sheet.Visuals.findIndex(item => visualId(item) === id);
  assert(index >= 0, `${id}: visual non trovato negli Approfondimenti`);
  assert.equal(visualId(replacement), id);
  sheet.Visuals[index] = replacement;
}
function calculated(definition, dataset, name, expression) {
  definition.CalculatedFields ||= [];
  const existing = definition.CalculatedFields.find(item =>
    item.DataSetIdentifier === dataset && item.Name === name);
  if (existing) existing.Expression = expression;
  else definition.CalculatedFields.push({ DataSetIdentifier: dataset, Name: name, Expression: expression });
}

function strutture(definition) {
  const dataset = 'az-bi-udo-provincia';
  const ambito = cat(dataset, 'ambito_descrizione', 'st-udo-ambit-status-ambito_descrizione-dim');
  const stato = cat(dataset, 'stato_udo_descrizione', 'st-udo-ambit-status-stato_udo_descrizione-dim');
  const count = num(dataset, 'udo_id', 'st-udo-ambit-status-udo_id-val', 'DISTINCT_COUNT');
  replace(definition, 'st-udo-ambit-status', { BarChartVisual: {
    VisualId: 'st-udo-ambit-status',
    Title: plain('Unità di offerta per ambito e stato'),
    Subtitle: { Visibility: 'HIDDEN' },
    ChartConfiguration: {
      FieldWells: { BarChartAggregatedFieldWells: {
        Category: [ambito], Values: [count], Colors: [stato]
      } },
      Orientation: 'HORIZONTAL', BarsArrangement: 'STACKED',
      CategoryLabelOptions: axis(ambito, 'Ambito'),
      ValueLabelOptions: axis(count, 'Numero di unità di offerta'),
      ColorLabelOptions: axis(stato, 'Stato dell’unità'),
      Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '70px' },
      DataLabels: { Visibility: 'HIDDEN', Overlap: 'DISABLE_OVERLAP' },
      VisualPalette: { ColorMap: [
        { Element: { FieldId: stato.CategoricalDimensionField.FieldId,
          FieldValue: 'Attiva' }, Color: '#2CAD00' },
        { Element: { FieldId: stato.CategoricalDimensionField.FieldId,
          FieldValue: 'Cessata' }, Color: '#DE3B00' }
      ] }
    }
  } });
}

function autorizzazione(definition) {
  const dataset = 'vw_bi_control_tower_sintesi_mock.csv';
  calculated(definition, dataset, 'Durata netta media - grafico', '{giorni_netti}');
  calculated(definition, dataset, 'Sospensioni medie - grafico', '{Sospensione entro durata lorda}');
  const group = cat(dataset, 'Gruppo durata complessiva', 'au-phase-duration-gruppo');
  const net = num(dataset, 'Durata netta media - grafico', 'au-phase-duration-netto', 'AVERAGE');
  const suspended = num(dataset, 'Sospensioni medie - grafico',
    'au-phase-duration-sospensione', 'AVERAGE');
  replace(definition, 'au-phase-duration', { BarChartVisual: {
    VisualId: 'au-phase-duration',
    Title: plain('Composizione della durata media'),
    Subtitle: { Visibility: 'HIDDEN' },
    ChartConfiguration: {
      FieldWells: { BarChartAggregatedFieldWells: {
        Category: [group], Values: [net, suspended], Colors: []
      } },
      Orientation: 'HORIZONTAL', BarsArrangement: 'STACKED',
      CategoryLabelOptions: { Visibility: 'HIDDEN' },
      ValueLabelOptions: axis(net, 'Giorni medi per pratica'),
      Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '70px' },
      DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' },
      VisualPalette: { ColorMap: [
        { Element: { FieldId: net.NumericalMeasureField.FieldId }, Color: '#218D8B' },
        { Element: { FieldId: suspended.NumericalMeasureField.FieldId }, Color: '#C66559' }
      ] }
    }
  } });
}

const patchers = { strutture, autorizzazione };
for (const view of onlyView ? [onlyView] : selected) {
  const analysisId = config.analyses?.[view];
  assert(analysisId, `Analisi ${view} non configurata`);
  const live = offline
    ? JSON.parse(fs.readFileSync(path.join(here, `repair-embedded-${view}.request.json`), 'utf8'))
    : await aws('describe-analysis-definition', [
      '--aws-account-id', config.accountId, '--analysis-id', analysisId]);
  const definition = structuredClone(live.Definition);
  assert.equal(definition.Sheets.length, 3);
  const before = definition.Sheets[1].Visuals.map(visualId);
  patchers[view](definition);
  assert.deepEqual(definition.Sheets[1].Visuals.map(visualId), before);
  const request = path.join(here, `final-chart-corrections-${view}.request.json`);
  fs.writeFileSync(request, JSON.stringify({ AwsAccountId: config.accountId,
    AnalysisId: analysisId, Name: live.Name, ThemeArn: live.ThemeArn,
    Definition: definition }, null, 2).replace(/[^\x00-\x7f]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`));
  console.log(`${view}: correzione pronta`);
  if (!publish) continue;
  await aws('update-analysis', ['--cli-input-json', `file://${request}`]);
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const state = (await aws('describe-analysis', [
      '--aws-account-id', config.accountId, '--analysis-id', analysisId])).Analysis;
    if (['UPDATE_SUCCESSFUL', 'CREATION_SUCCESSFUL'].includes(state.Status)) {
      ready = true; break;
    }
    if (['UPDATE_FAILED', 'CREATION_FAILED'].includes(state.Status))
      throw new Error(`${view}: ${JSON.stringify(state.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  assert(ready, `${view}: aggiornamento non terminato`);
  console.log(`${view}: analisi aggiornata`);
}
