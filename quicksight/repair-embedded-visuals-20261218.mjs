// Sostituisce i quattro Highcharts che non si aprono nell'embed HTTP locale.
// Anteprima: node quicksight/repair-embedded-visuals-20261218.mjs
// Applica: node quicksight/repair-embedded-visuals-20261218.mjs --publish
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const run = promisify(execFile);
const views = ['strutture', 'autorizzazione', 'accreditamento'];
const publish = process.argv.includes('--publish');
const viewIndex = process.argv.indexOf('--view');
const onlyView = viewIndex < 0 ? null : process.argv[viewIndex + 1];
assert(!onlyView || views.includes(onlyView), `Vista non valida: ${onlyView}`);
const clone = structuredClone;
const plain = text => ({ Visibility: 'VISIBLE', FormatText: { PlainText: text } });
const col = (dataset, name) => ({ DataSetIdentifier: dataset, ColumnName: name });
const category = (dataset, name, id) => ({ CategoricalDimensionField: {
  FieldId: id, Column: col(dataset, name) } });
const number = (dataset, name, id, aggregate) => ({ NumericalMeasureField: {
  FieldId: id, Column: col(dataset, name),
  AggregationFunction: { SimpleNumericalAggregation: aggregate }
} });
const axis = (field, text) => ({ Visibility: 'VISIBLE', AxisLabelOptions: [{
  ApplyTo: { Column: Object.values(field)[0].Column, FieldId: Object.values(field)[0].FieldId },
  CustomLabel: text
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
function replace(definition, id, next) {
  const sheet = definition.Sheets[1];
  const index = sheet.Visuals.findIndex(item => visualId(item) === id);
  assert(index >= 0 && sheet.Visuals[index].PluginVisual,
    `${id}: atteso il visual Highcharts originale`);
  assert.equal(visualId(next), id);
  sheet.Visuals[index] = next;
}
function calculated(definition, dataset, name, expression) {
  definition.CalculatedFields ||= [];
  const field = definition.CalculatedFields.find(item =>
    item.DataSetIdentifier === dataset && item.Name === name);
  if (field) field.Expression = expression;
  else definition.CalculatedFields.push({ DataSetIdentifier: dataset, Name: name, Expression: expression });
}
const scatter = (id, heading, subtitle, wells, labels) => ({ ScatterPlotVisual: {
  VisualId: id, Title: plain(heading), Subtitle: plain(subtitle),
  ChartConfiguration: {
    FieldWells: { ScatterPlotCategoricallyAggregatedFieldWells: wells },
    XAxisLabelOptions: axis(wells.XAxis[0], labels[0]),
    YAxisLabelOptions: axis(wells.YAxis[0], labels[1]),
    Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '70px' },
    DataLabels: { Visibility: 'HIDDEN' },
    VisualPalette: { ChartColor: '#247D93' }
  }
} });

function strutture(definition) {
  const udoDataset = 'az-bi-udo-provincia';
  calculated(definition, udoDataset, 'UDO attiva per grafico',
    "ifelse({stato_udo_descrizione} = 'Attiva', 1, 0)");
  calculated(definition, udoDataset, 'Quota UDO attive per grafico',
    "ifelse({stato_udo_descrizione} = 'Attiva', 100, 0)");
  const udoCount = number(udoDataset, 'udo_id', 'st-udo-ambit-status-total-x', 'DISTINCT_COUNT');
  const activeShare = number(udoDataset, 'Quota UDO attive per grafico',
    'st-udo-ambit-status-active-y', 'AVERAGE');
  const activeCount = number(udoDataset, 'UDO attiva per grafico',
    'st-udo-ambit-status-active-size', 'SUM');
  replace(definition, 'st-udo-ambit-status', scatter('st-udo-ambit-status',
    'Unità di offerta per ambito',
    'Ogni bolla è un ambito · X: unità totali · Y: quota attiva · dimensione: unità attive',
    { Category: [category(udoDataset, 'ambito_descrizione', 'st-udo-ambit-status-ambito')],
      XAxis: [udoCount], YAxis: [activeShare], Size: [activeCount] },
    ['Numero di unità di offerta', 'Unità attive (%)']));

  const titleDataset = 'az-bi-titoli-provincia';
  const condition = category(titleDataset, 'Condizione titolo', 'st-title-condition-condizione');
  const count = number(titleDataset, 'titolo_id', 'st-title-condition-count', 'DISTINCT_COUNT');
  const pie = { VisualId: 'st-title-condition',
    Title: plain('Titoli per condizione di scadenza'),
    Subtitle: plain('Situazione alla data odierna · tutti i titoli, indipendentemente dall’anno di emissione'),
    ChartConfiguration: {
      FieldWells: { PieChartAggregatedFieldWells: {
        Category: [condition], Values: [count]
      } },
      DonutOptions: { ArcOptions: { ArcThickness: 'MEDIUM' } },
      CategoryLabelOptions: axis(condition, 'Condizione di scadenza'),
      ValueLabelOptions: axis(count, 'Numero di titoli'),
      Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '80px' },
      DataLabels: { Visibility: 'VISIBLE', LabelContent: 'PERCENT', Overlap: 'DISABLE_OVERLAP' },
      VisualPalette: { ColorMap: [
    { Element: { FieldId: condition.CategoricalDimensionField.FieldId,
      FieldValue: 'Scaduto' }, Color: '#C66559' },
    { Element: { FieldId: condition.CategoricalDimensionField.FieldId,
      FieldValue: 'Entro 60 giorni' }, Color: '#DEA054' },
    { Element: { FieldId: condition.CategoricalDimensionField.FieldId,
      FieldValue: 'Non in scadenza' }, Color: '#218D8B' }
      ] }
    }
  };
  replace(definition, 'st-title-condition', { PieChartVisual: pie });
  const periodIndex = definition.FilterGroups.findIndex(item =>
    item.FilterGroupId === 'st-condition-period');
  assert(periodIndex >= 0, 'Filtro sul periodo di emissione non trovato');
  definition.FilterGroups.splice(periodIndex, 1);
}

function autorizzazione(definition) {
  const dataset = 'vw_bi_control_tower_sintesi_mock.csv';
  const group = category(dataset, 'Gruppo durata complessiva', 'au-phase-duration-gruppo');
  const net = number(dataset, 'giorni_netti', 'au-phase-duration-netto', 'AVERAGE');
  const suspension = number(dataset, 'Sospensione entro durata lorda',
    'au-phase-duration-sospensione', 'AVERAGE');
  replace(definition, 'au-phase-duration', { WaterfallVisual: {
    VisualId: 'au-phase-duration',
    Title: plain('Da durata netta a durata lorda'),
    Subtitle: plain('Giorni medi per pratica: gestione netta + sospensioni = durata complessiva'),
    ChartConfiguration: {
      FieldWells: { WaterfallChartAggregatedFieldWells: {
        Categories: [group], Values: [net, suspension]
      } },
      WaterfallChartOptions: { TotalBarLabel: 'Durata complessiva' },
      CategoryAxisLabelOptions: axis(group, 'Pratiche'),
      PrimaryYAxisLabelOptions: axis(net, 'Giorni medi'),
      DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' },
      Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '60px' }
    }
  } });
}

function accreditamento(definition) {
  const dataset = 'vw_bi_accreditamenti_richieste_pareri_mock.csv';
  const due = number(dataset, 'Giorni termine parere', 'ac-opinion-time-termine-x', 'AVERAGE');
  const actual = number(dataset, 'Giorni risposta parere', 'ac-opinion-time-risposta-y', 'AVERAGE');
  replace(definition, 'ac-opinion-time', scatter('ac-opinion-time',
    'Pareri: scadenza e risposta per ente',
    'Ogni punto è un ente · sopra la parità significa risposta oltre il termine · soli pareri ricevuti',
    { Category: [category(dataset, 'parere_ente', 'ac-opinion-time-ente')],
      XAxis: [due], YAxis: [actual] },
    ['Giorni medi fino al termine', 'Giorni medi fino alla risposta']));
}

const patchers = { strutture, autorizzazione, accreditamento };
for (const view of onlyView ? [onlyView] : views) {
  const analysisId = config.analyses?.[view];
  assert(analysisId, `Analisi ${view} non configurata`);
  const live = await aws('describe-analysis-definition', [
    '--aws-account-id', config.accountId, '--analysis-id', analysisId]);
  const definition = clone(live.Definition);
  const before = definition.Sheets[1].Visuals.map(visualId);
  patchers[view](definition);
  assert.deepEqual(definition.Sheets[1].Visuals.map(visualId), before);
  assert(!definition.Sheets.some(sheet => sheet.Visuals.some(item => item.PluginVisual)),
    `${view}: rimangono visual Highcharts`);
  const request = path.join(here, `repair-embedded-${view}.request.json`);
  fs.writeFileSync(request, JSON.stringify({ AwsAccountId: config.accountId,
    AnalysisId: analysisId, Name: live.Name, ThemeArn: live.ThemeArn,
    Definition: definition }, null, 2).replace(/[^\x00-\x7f]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`));
  console.log(`${view}: preparati visual nativi QuickSight`);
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
