// Script storico: le varianti Highcharts non funzionano nell'embed HTTP della demo.
// Anteprima locale: node quicksight/diversify-deepdives-20261218.mjs --offline
// La pubblicazione è disabilitata; usare le correzioni native successive.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const run = promisify(execFile);
const publish = process.argv.includes('--publish');
const offline = process.argv.includes('--offline');
if (publish) throw new Error('Script storico: i visual Highcharts non si aprono nella demo HTTP. Usa le correzioni native in repair-embedded-visuals-20261218.mjs e final-chart-corrections-20261218.mjs.');
const viewIndex = process.argv.indexOf('--view');
const onlyView = viewIndex < 0 ? null : process.argv[viewIndex + 1];
const views = ['control-tower', 'strutture', 'mezzi', 'autorizzazione', 'accreditamento', 'visite'];
assert(!onlyView || views.includes(onlyView), `Vista non valida: ${onlyView}`);
assert(!offline || !publish, 'La modalità offline prepara solo anteprime.');

const clone = structuredClone;
const visualId = visual => Object.values(visual)[0].VisualId;
const plain = text => ({ Visibility: 'VISIBLE', FormatText: { PlainText: text } });
const col = (dataset, name) => ({ DataSetIdentifier: dataset, ColumnName: name });
const number = (dataset, name, fieldId, aggregate) => ({ NumericalMeasureField: {
  FieldId: fieldId, Column: col(dataset, name),
  AggregationFunction: { SimpleNumericalAggregation: aggregate }
} });
const countText = (dataset, name, fieldId) => ({ CategoricalMeasureField: {
  FieldId: fieldId, Column: col(dataset, name), AggregationFunction: 'DISTINCT_COUNT'
} });
const category = (dataset, name, fieldId) => ({ CategoricalDimensionField: {
  FieldId: fieldId, Column: col(dataset, name)
} });
const pluginArn = 'arn:aws:quicksight::aws:visualplugin/highcharts/alias/V1';

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args,
      '--region', config.region || 'eu-central-1', '--profile', config.awsProfile,
      '--output', 'json'], { windowsHide: true, maxBuffer: 24 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' } });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}
function save(name, value) {
  const file = path.join(here, name);
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7f]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}
function source(view) {
  return JSON.parse(fs.readFileSync(path.join(here, `work-${view}.snapshot.json`), 'utf8'));
}
function findVisual(definition, id) {
  const match = definition.Sheets.flatMap(sheet => sheet.Visuals || []).find(item => visualId(item) === id);
  assert(match, `Visual ${id} non trovato`);
  return match;
}
function replace(definition, id, replacement) {
  const sheet = definition.Sheets[1];
  const index = sheet.Visuals.findIndex(visual => visualId(visual) === id);
  assert(index >= 0, `${id}: visual non presente negli Approfondimenti`);
  assert.equal(visualId(replacement), id);
  sheet.Visuals[index] = replacement;
}
function calculated(definition, dataset, name, expression) {
  definition.CalculatedFields ||= [];
  const existing = definition.CalculatedFields.find(field =>
    field.DataSetIdentifier === dataset && field.Name === name);
  if (existing) existing.Expression = expression;
  else definition.CalculatedFields.push({ DataSetIdentifier: dataset, Name: name, Expression: expression });
}
function highchart(id, heading, subtitle, dimensions, measures, chartCode) {
  return { PluginVisual: {
    VisualId: id, PluginArn: pluginArn, Title: plain(heading), Subtitle: plain(subtitle),
    ChartConfiguration: {
      FieldWells: [
        ...(dimensions.length ? [{ AxisName: 'GROUP_BY', Dimensions: dimensions }] : []),
        { AxisName: 'VALUE', Measures: measures }
      ],
      VisualOptions: { VisualProperties: [{ Name: 'codeEditor', Value: JSON.stringify(chartCode) }] }
    }
  } };
}
function assertScope(definition, id) {
  const scope = (definition.FilterGroups || []).flatMap(group =>
    group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || [])
    .filter(item => item.SheetId === definition.Sheets[1].SheetId &&
      (item.Scope === 'ALL_VISUALS' || item.VisualIds?.includes(id)));
  assert(scope.length, `${id}: nessun filtro associato agli Approfondimenti`);
}

function controlTower(definition) {
  const ds = 'vw_bi_control_tower_sintesi_mock.csv';
  calculated(definition, ds, 'Inattività percentuale per grafico',
    "ifelse(dateDiff({data_ultima_attivita}, now(), 'DD') >= 30, 100, 0)");
  const x = countText(ds, 'procedimento_id', 'ct-idle-office-procedimenti-x');
  const y = number(ds, 'Inattività percentuale per grafico', 'ct-idle-office-inattivita-y', 'AVERAGE');
  const size = number(ds, 'Pratica a rischio', 'ct-idle-office-rischio-size', 'SUM');
  replace(definition, 'ct-idle-office', { ScatterPlotVisual: {
    VisualId: 'ct-idle-office',
    Title: plain('Carico e inattività per ufficio'),
    Subtitle: plain('Ogni bolla è un ufficio · X: pratiche · Y: quota inattiva da 30 giorni · dimensione: pratiche a rischio SLA'),
    ChartConfiguration: {
      FieldWells: { ScatterPlotCategoricallyAggregatedFieldWells: {
        Category: [category(ds, 'ufficio', 'ct-idle-office-ufficio-color')],
        XAxis: [x], YAxis: [y], Size: [size]
      } },
      XAxisLabelOptions: { Visibility: 'VISIBLE', AxisLabelOptions: [{
        ApplyTo: { Column: x.CategoricalMeasureField.Column, FieldId: x.CategoricalMeasureField.FieldId },
        CustomLabel: 'Numero pratiche' }] },
      YAxisLabelOptions: { Visibility: 'VISIBLE', AxisLabelOptions: [{
        ApplyTo: { Column: y.NumericalMeasureField.Column, FieldId: y.NumericalMeasureField.FieldId },
        CustomLabel: 'Pratiche inattive (%)' }] },
      Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '70px' },
      DataLabels: { Visibility: 'HIDDEN' },
      VisualPalette: { ChartColor: '#247D93' }
    }
  } });
  assertScope(definition, 'ct-idle-office');
}

function strutture(definition) {
  const udo = findVisual(definition, 'st-udo-ambit-status');
  const wells = udo.BarChartVisual?.ChartConfiguration.FieldWells.BarChartAggregatedFieldWells || {
    Category: [udo.PluginVisual.ChartConfiguration.FieldWells[0].Dimensions[0]],
    Colors: [udo.PluginVisual.ChartConfiguration.FieldWells[0].Dimensions[1]],
    Values: udo.PluginVisual.ChartConfiguration.FieldWells[1].Measures
  };
  const packedCode = {
    chart: { type: 'packedbubble', backgroundColor: 'transparent', spacing: [16, 12, 14, 12] },
    title: { text: '' }, credits: { enabled: false },
    legend: { align: 'center', verticalAlign: 'bottom', itemStyle: { fontSize: '11px' } },
    tooltip: { useHTML: true, pointFormat: '<b>{series.name}</b><br/>{point.name}: <b>{point.value:,.0f}</b> unità' },
    plotOptions: { packedbubble: {
      minSize: '24%', maxSize: '105%',
      layoutAlgorithm: { splitSeries: false, gravitationalConstant: 0.02 },
      dataLabels: { enabled: true, format: '{point.name}',
        filter: { property: 'y', operator: '>', value: 12 },
        style: { color: '#123C4B', textOutline: 'none', fontSize: '10px' } }
    } },
    series: ['map', ['unique', ['getColumn', 0]], {
      name: ['item'],
      data: ['map', ['filter', ['getColumn', 0, 1, 2],
        ['==', ['get', ['item'], 0], ['item', 2]]],
      { name: ['get', ['item'], 1], value: ['get', ['item'], 2] }]
    }]
  };
  replace(definition, 'st-udo-ambit-status', highchart('st-udo-ambit-status',
    'Unità di offerta per ambito e stato', 'Dimensione della bolla = numero di unità · colore = ambito',
    [wells.Category[0], wells.Colors[0]], wells.Values, packedCode));

  const titles = findVisual(definition, 'st-title-condition');
  const titleWells = titles.BarChartVisual?.ChartConfiguration.FieldWells.BarChartAggregatedFieldWells || {
    Category: titles.PluginVisual.ChartConfiguration.FieldWells[0].Dimensions,
    Values: titles.PluginVisual.ChartConfiguration.FieldWells[1].Measures
  };
  const dotData = ['map', ['getColumn', 0, 1], {
    y: ['get', ['item'], 1],
    color: ['case',
      ['==', ['get', ['item'], 0], 'Scaduto'], '#C66559',
      ['==', ['get', ['item'], 0], 'Entro 60 giorni'], '#DEA054', '#218D8B']
  }];
  const lollipopCode = {
    chart: { backgroundColor: 'transparent', spacing: [18, 12, 20, 12] },
    title: { text: '' }, credits: { enabled: false }, legend: { enabled: false },
    xAxis: { categories: ['getColumn', 0], lineColor: '#CEDDDD',
      labels: { style: { color: '#284D5D', fontSize: '12px' } } },
    yAxis: { min: 0, title: { text: 'Numero di titoli' }, gridLineColor: '#E8F0F1' },
    tooltip: { shared: false, pointFormat: '<b>{point.y:,.0f}</b> titoli' },
    series: [
      { type: 'column', name: 'Stelo', data: dotData,
        pointWidth: 3, borderWidth: 0, enableMouseTracking: false },
      { type: 'line', name: 'Titoli', data: dotData,
        lineWidth: 0, marker: { enabled: true, radius: 9, lineWidth: 2, lineColor: '#FFFFFF' } }
    ]
  };
  replace(definition, 'st-title-condition', highchart('st-title-condition',
    'Titoli per condizione di scadenza', 'Confronto fra titoli scaduti, entro 60 giorni e non in scadenza',
    titleWells.Category, titleWells.Values, lollipopCode));
  assertScope(definition, 'st-udo-ambit-status');
  assertScope(definition, 'st-title-condition');
}

function mezzi(definition) {
  const ds = 'vw_bi_mezzi_anagrafica.csv';
  calculated(definition, ds, 'Collegamento provvedimento AU',
    "ifelse({numero_provvedimenti_au} > 0, 'Con provvedimento AU collegato', 'Senza provvedimento AU collegato')");
  const template = clone(findVisual(definition, 'mz-types').PieChartVisual);
  template.VisualId = 'mz-brand';
  template.Title = plain('Mezzi e provvedimenti AU collegati');
  template.Subtitle = plain('Collegamento registrato nei dati · non indica la validità giuridica del mezzo');
  const chart = template.ChartConfiguration;
  const dim = category(ds, 'Collegamento provvedimento AU', 'mz-brand-provvedimento-au-dim');
  const val = clone(chart.FieldWells.PieChartAggregatedFieldWells.Values[0]);
  val.NumericalMeasureField.FieldId = 'mz-brand-mezzo-id-val';
  chart.FieldWells.PieChartAggregatedFieldWells = { Category: [dim], Values: [val] };
  chart.CategoryLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
    ApplyTo: { Column: dim.CategoricalDimensionField.Column, FieldId: dim.CategoricalDimensionField.FieldId },
    CustomLabel: 'Collegamento AU' }] };
  chart.ValueLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
    ApplyTo: { Column: val.NumericalMeasureField.Column, FieldId: val.NumericalMeasureField.FieldId },
    CustomLabel: 'Numero mezzi' }] };
  chart.Legend = { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '80px' };
  chart.DataLabels = { Visibility: 'VISIBLE', LabelContent: 'PERCENT', Overlap: 'DISABLE_OVERLAP' };
  chart.VisualPalette = { ColorMap: [
    { Element: { FieldId: dim.CategoricalDimensionField.FieldId,
      FieldValue: 'Con provvedimento AU collegato' }, Color: '#218D8B' },
    { Element: { FieldId: dim.CategoricalDimensionField.FieldId,
      FieldValue: 'Senza provvedimento AU collegato' }, Color: '#D9955E' }
  ] };
  replace(definition, 'mz-brand', { PieChartVisual: template });
  assertScope(definition, 'mz-brand');
}

function autorizzazione(definition) {
  const ds = 'vw_bi_control_tower_sintesi_mock.csv';
  // Alcune righe sintetiche hanno sospensioni superiori alla durata lorda;
  // il netto è già troncato a zero, quindi il contributo va limitato alla durata.
  calculated(definition, ds, 'Sospensione entro durata lorda',
    'ifelse({giorni_sospensione} > {giorni_lordi}, {giorni_lordi}, {giorni_sospensione})');
  calculated(definition, ds, 'Gruppo durata complessiva', "'Tutte le pratiche'");
  const total = category(ds, 'Gruppo durata complessiva', 'au-phase-duration-gruppo-dim');
  const net = number(ds, 'giorni_netti', 'au-phase-duration-netto-val', 'AVERAGE');
  const suspended = number(ds, 'Sospensione entro durata lorda',
    'au-phase-duration-sospensione-val', 'AVERAGE');
  const waterfallCode = {
    chart: { type: 'waterfall', backgroundColor: 'transparent', spacing: [18, 16, 12, 16] },
    title: { text: '' }, credits: { enabled: false }, legend: { enabled: false },
    xAxis: { type: 'category', lineColor: '#CEDDDD',
      labels: { style: { color: '#284D5D', fontSize: '11px' } } },
    yAxis: { min: 0, title: { text: 'Giorni medi' }, gridLineColor: '#E8F0F1' },
    tooltip: { pointFormat: '<b>{point.y:,.1f}</b> giorni medi' },
    plotOptions: { series: { dataLabels: { enabled: true, format: '{point.y:,.0f}',
      style: { fontSize: '11px', textOutline: 'none' } } } },
    series: [{ name: 'Durata media', data: [
      { name: 'Gestione netta', y: ['get', ['getColumn', 1], 0], color: '#218D8B' },
      { name: 'Sospensioni', y: ['get', ['getColumn', 2], 0], color: '#D9955E' },
      { name: 'Durata lorda', isSum: true, color: '#16516B' }
    ] }]
  };
  replace(definition, 'au-phase-duration', highchart('au-phase-duration',
    'Da durata netta a durata lorda',
    'Media per pratica nel periodo · le sospensioni sono limitate alla durata lorda',
    [total], [net, suspended], waterfallCode));
  assertScope(definition, 'au-phase-duration');
}

function accreditamento(definition) {
  const ds = 'vw_bi_accreditamenti_richieste_pareri_mock.csv';
  calculated(definition, ds, 'Giorni termine parere',
    "ifelse(isNotNull({parere_data_ricezione}), dateDiff({parere_data_richiesta}, {parere_data_termine}, 'DD'), NULL)");
  const entity = category(ds, 'parere_ente', 'ac-opinion-time-parere-ente-dim');
  const due = number(ds, 'Giorni termine parere', 'ac-opinion-time-termine-val', 'AVERAGE');
  const actual = number(ds, 'Giorni risposta parere', 'ac-opinion-time-risposta-val', 'AVERAGE');
  const slopeCode = {
    chart: { type: 'line', backgroundColor: 'transparent', spacing: [16, 14, 10, 14] },
    title: { text: '' }, credits: { enabled: false },
    xAxis: { categories: ['Termine previsto', 'Risposta effettiva'],
      labels: { style: { color: '#284D5D', fontSize: '11px' } } },
    yAxis: { min: 0, title: { text: 'Giorni medi dalla richiesta' }, gridLineColor: '#E8F0F1' },
    legend: { align: 'center', verticalAlign: 'bottom', itemStyle: { fontSize: '10px' } },
    tooltip: { pointFormat: '{series.name}: <b>{point.y:,.1f}</b> giorni' },
    plotOptions: { line: { lineWidth: 3, marker: { enabled: true, radius: 6 } } },
    series: ['map', ['getColumn', 0, 1, 2], {
      type: 'line', name: ['get', ['item'], 0],
      data: [['get', ['item'], 1], ['get', ['item'], 2]]
    }]
  };
  replace(definition, 'ac-opinion-time', highchart('ac-opinion-time',
    'Pareri: termine e risposta per ente',
    'Giorni medi dalla richiesta · confronto sui soli pareri ricevuti',
    [entity], [due, actual], slopeCode));
  assertScope(definition, 'ac-opinion-time');
}

function visite(definition) {
  const ds = 'vw_bi_valutatori_capacita_mock.csv';
  const original = clone(findVisual(definition, 'vi-prescription-due').LineChartVisual);
  original.VisualId = 'vi-evaluator-availability';
  original.Title = plain('Capacità dei valutatori nel tempo');
  original.Subtitle = plain('Ore mensili impegnate e disponibili · dati di capacità sintetici');
  const date = { DateDimensionField: {
    FieldId: 'vi-evaluator-availability-periodo-dim', Column: col(ds, 'periodo_riferimento'),
    DateGranularity: 'MONTH', FormatConfiguration: { DateTimeFormat: 'MM/yyyy' }
  } };
  const committed = number(ds, 'ore_impegnate', 'vi-evaluator-availability-impegnate-val', 'SUM');
  const available = number(ds, 'ore_disponibili', 'vi-evaluator-availability-disponibili-val', 'SUM');
  const chart = original.ChartConfiguration;
  chart.Type = 'STACKED_AREA';
  chart.FieldWells.LineChartAggregatedFieldWells = { Category: [date],
    Values: [committed, available], Colors: [] };
  chart.XAxisLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
    ApplyTo: { Column: date.DateDimensionField.Column, FieldId: date.DateDimensionField.FieldId },
    CustomLabel: 'Mese' }] };
  chart.PrimaryYAxisLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
    ApplyTo: { Column: committed.NumericalMeasureField.Column,
      FieldId: committed.NumericalMeasureField.FieldId }, CustomLabel: 'Ore di capacità' }] };
  chart.Legend = { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '65px' };
  chart.VisualPalette = { ColorMap: [
    { Element: { FieldId: committed.NumericalMeasureField.FieldId }, Color: '#D9955E' },
    { Element: { FieldId: available.NumericalMeasureField.FieldId }, Color: '#218D8B' }
  ] };
  delete original.ColumnHierarchies;
  replace(definition, 'vi-evaluator-availability', { LineChartVisual: original });
  assertScope(definition, 'vi-evaluator-availability');
}

const patchers = { 'control-tower': controlTower, strutture, mezzi, autorizzazione,
  accreditamento, visite };
async function waitForAnalysis(id) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const state = (await aws('describe-analysis', ['--aws-account-id', config.accountId,
      '--analysis-id', id])).Analysis;
    if (['UPDATE_SUCCESSFUL', 'CREATION_SUCCESSFUL'].includes(state.Status)) return;
    if (['UPDATE_FAILED', 'CREATION_FAILED'].includes(state.Status))
      throw new Error(`${id}: ${JSON.stringify(state.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`${id}: aggiornamento non terminato`);
}

for (const view of onlyView ? [onlyView] : views) {
  const id = config.analyses?.[view];
  assert(id, `Analisi ${view} non configurata`);
  const live = offline ? source(view) : await aws('describe-analysis-definition', [
    '--aws-account-id', config.accountId, '--analysis-id', id]);
  assert(live.Definition?.Sheets?.length === 3, `${view}: attesi Sintesi, Approfondimenti, Registro`);
  const definition = clone(live.Definition);
  patchers[view](definition);
  const before = live.Definition.Sheets[1].Visuals.map(visualId);
  const after = definition.Sheets[1].Visuals.map(visualId);
  assert.deepEqual(after, before, `${view}: gli identificativi dei visual non devono cambiare`);
  save(`before-diversify-${view}.snapshot.json`, live);
  const request = save(`diversify-${view}-analysis.request.json`, {
    AwsAccountId: config.accountId, AnalysisId: id, Name: live.Name,
    Definition: definition, ThemeArn: live.ThemeArn
  });
  console.log(`${view}: preparati ${definition.Sheets[1].Visuals.length} visual; request ${request}`);
  if (!publish) continue;
  await aws('update-analysis', ['--cli-input-json', request]);
  await waitForAnalysis(id);
  const verified = await aws('describe-analysis-definition', ['--aws-account-id', config.accountId,
    '--analysis-id', id]);
  assert.deepEqual(verified.Definition.Sheets[1].Visuals.map(visualId), after,
    `${view}: visual non aggiornati`);
  console.log(`${view}: analisi aggiornata`);
}
