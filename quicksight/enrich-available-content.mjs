// Integra i contenuti gia disponibili nei sei fogli di Approfondimento e nei Registri.
// Anteprima: node quicksight/enrich-available-content.mjs [--view nome]
// Aggiorna analisi: node quicksight/enrich-available-content.mjs --publish [--view nome]
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const schemas = JSON.parse(fs.readFileSync(path.join(here, 'compact-schemas.snapshot.json'), 'utf8')).datasets;
const schema = new Map(schemas.map(item => [item.name, item]));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const execute = promisify(execFile);
const publish = process.argv.includes('--publish');
const viewIndex = process.argv.indexOf('--view');
const onlyView = viewIndex < 0 ? null : process.argv[viewIndex + 1];
const names = ['control-tower', 'strutture', 'mezzi', 'autorizzazione', 'accreditamento', 'visite'];
if (onlyView && !names.includes(onlyView)) throw new Error(`Vista sconosciuta: ${onlyView}`);
const paths = onlyView ? [onlyView] : names;
const datasets = {
  ct: 'vw_bi_control_tower_sintesi_mock.csv',
  title: 'az-bi-titoli-provincia', udo: 'az-bi-udo-provincia',
  vehicle: 'vw_bi_mezzi_anagrafica.csv',
  provision: 'vw_bi_mezzi_provvedimenti.csv',
  ac: 'vw_bi_accreditamenti_richieste_pareri_mock.csv',
  visit: 'vw_bi_visite_valutazioni_mock.csv',
  nc: 'vw_bi_non_conformita_prescrizioni_mock.csv'
};
const derivedTypes = {
  [datasets.title]: { scadenza: 'DATETIME', titolo_tipo_descrizione: 'STRING', titolo_id: 'INTEGER' },
  [datasets.udo]: { ambito_descrizione: 'STRING', stato_udo_descrizione: 'STRING', udo_id: 'INTEGER' }
};

async function aws(operation, args = []) {
  try {
    const { stdout } = await execute(cli, ['quicksight', operation, ...args,
      '--region', config.region || 'eu-central-1', '--profile', config.awsProfile, '--output', 'json'], {
      windowsHide: true, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' }
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}
function save(name, value) {
  const file = path.join(here, name);
  fs.writeFileSync(file, JSON.stringify(value, null, 2).replace(/[^\x00-\x7f]/g,
    c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
  return `file://${file}`;
}
function kind(ds, name) {
  return derivedTypes[ds]?.[name] || schema.get(ds)?.columns.find(c => c.name === name)?.type;
}
function col(ds, name) {
  assert(kind(ds, name), `${ds}: colonna ${name} assente`);
  return { DataSetIdentifier: ds, ColumnName: name };
}
function fieldId(id, name, suffix) { return `${id}-${name}-${suffix}`.replace(/[^a-zA-Z0-9_-]/g, '-'); }
function dimension(ds, name, id, granularity = 'DAY') {
  const base = { FieldId: fieldId(id, name, 'dim'), Column: col(ds, name) };
  switch (kind(ds, name)) {
    case 'DATETIME': return { DateDimensionField: { ...base, DateGranularity: granularity,
      FormatConfiguration: { DateTimeFormat: granularity === 'MONTH' ? 'MM/yyyy' : 'dd/MM/yyyy' } } };
    case 'STRING': return { CategoricalDimensionField: base };
    default: return { NumericalDimensionField: base };
  }
}
function measure(ds, name, id, aggregate = 'DISTINCT_COUNT') {
  const base = { FieldId: fieldId(id, name, 'val'), Column: col(ds, name) };
  return kind(ds, name) === 'STRING'
    ? { CategoricalMeasureField: { ...base, AggregationFunction: aggregate } }
    : { NumericalMeasureField: { ...base, AggregationFunction: { SimpleNumericalAggregation: aggregate } } };
}
function title(text) { return { Visibility: 'VISIBLE', FormatText: { PlainText: text } }; }
function axis(ds, name, id, label, suffix = 'dim') {
  return { Visibility: 'VISIBLE', AxisLabelOptions: [{ ApplyTo: { Column: col(ds, name),
    FieldId: fieldId(id, name, suffix) }, CustomLabel: label }] };
}
function chart(id, label, ds, category, value, options = {}) {
  const { color, date, aggregate = 'DISTINCT_COUNT', orientation = 'HORIZONTAL',
    catLabel = category.replaceAll('_', ' '), valueLabel = 'Numero', colorLabel = color || '' } = options;
  const wells = { Category: [dimension(ds, category, id, date ? 'MONTH' : 'DAY')],
    Values: [measure(ds, value, id, aggregate)] };
  if (color) wells.Colors = [dimension(ds, color, id)];
  const common = {
    Orientation: orientation, BarsArrangement: color ? 'STACKED' : 'CLUSTERED',
    FieldWells: { BarChartAggregatedFieldWells: wells },
    CategoryLabelOptions: axis(ds, category, id, catLabel),
    ValueLabelOptions: axis(ds, value, id, valueLabel, 'val'),
    DataLabels: { Visibility: 'HIDDEN' },
    Legend: color ? { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '70px' } : { Visibility: 'HIDDEN' },
    VisualPalette: { ChartColor: '#247D93' }
  };
  if (color) common.ColorLabelOptions = axis(ds, color, id, colorLabel);
  return { BarChartVisual: { VisualId: id, Title: title(label), ChartConfiguration: common } };
}
function line(id, label, ds, date, value, valueLabel) {
  return { LineChartVisual: { VisualId: id, Title: title(label), ChartConfiguration: {
    FieldWells: { LineChartAggregatedFieldWells: { Category: [dimension(ds, date, id, 'MONTH')],
      Values: [measure(ds, value, id)] } },
    DataLabels: { Visibility: 'HIDDEN' }, VisualPalette: { ChartColor: '#247D93' },
    XAxisLabelOptions: axis(ds, date, id, 'Mese'),
    PrimaryYAxisLabelOptions: axis(ds, value, id, valueLabel, 'val'),
    Legend: { Visibility: 'HIDDEN' }
  } } };
}
function heatmap(id, label, ds, rows, columns, value, labels) {
  return { HeatMapVisual: { VisualId: id, Title: title(label), ChartConfiguration: {
    FieldWells: { HeatMapAggregatedFieldWells: { Rows: [dimension(ds, rows, id)],
      Columns: [dimension(ds, columns, id)], Values: [measure(ds, value, id)] } },
    DataLabels: { Visibility: 'HIDDEN' },
    RowLabelOptions: axis(ds, rows, id, labels[0]), ColumnLabelOptions: axis(ds, columns, id, labels[1]),
    Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '46px' },
    ColorScale: { ColorFillType: 'GRADIENT', Colors: [
      { Color: '#E8F5F1' }, { Color: '#A8D9CC' }, { Color: '#247D93' }] }
  } } };
}
const additions = {
  'control-tower': [
    chart('ct-office-status', 'Carico per ufficio e stato', datasets.ct, 'ufficio', 'procedimento_id',
      { color: 'stato_corrente', catLabel: 'Ufficio', valueLabel: 'Procedimenti', colorLabel: 'Stato pratica' }),
    chart('ct-type-duration', 'Tempi netti per tipologia', datasets.ct, 'tipologia_procedimento', 'giorni_netti',
      { aggregate: 'AVERAGE', catLabel: 'Tipologia di procedimento', valueLabel: 'Giorni medi netti' })
  ],
  strutture: [
    line('st-expiry-trend', 'Scadenze dei titoli per mese', datasets.title, 'scadenza', 'titolo_id', 'Titoli in scadenza'),
    chart('st-udo-ambit-status', 'Unità di offerta per ambito e stato', datasets.udo,
      'ambito_descrizione', 'udo_id', { color: 'stato_udo_descrizione', catLabel: 'Ambito',
        valueLabel: 'Unità di offerta', colorLabel: 'Stato dell’unità' })
  ],
  mezzi: [
    line('mz-provisions-trend', 'Provvedimenti sui mezzi per mese', datasets.provision,
      'atto_data', 'titolo_id', 'Provvedimenti')
  ],
  autorizzazione: [
    chart('au-office-status', 'Pratiche per ufficio e stato', datasets.ct, 'ufficio', 'procedimento_id',
      { color: 'stato_corrente', catLabel: 'Ufficio', valueLabel: 'Pratiche', colorLabel: 'Stato pratica' }),
    chart('au-phase-duration', 'Tempi netti per fase corrente', datasets.ct, 'fase_corrente', 'giorni_netti',
      { aggregate: 'AVERAGE', catLabel: 'Fase corrente', valueLabel: 'Giorni medi netti' })
  ],
  accreditamento: [
    chart('ac-opinion-status', 'Pareri per ente e stato', datasets.ac, 'parere_ente', 'parere_id',
      { color: 'parere_stato', catLabel: 'Ente del parere', valueLabel: 'Pareri', colorLabel: 'Stato del parere' }),
    chart('ac-request-outcome', 'Richieste per esito finale', datasets.ac, 'esito_finale', 'richiesta_id',
      { catLabel: 'Esito', valueLabel: 'Richieste' })
  ],
  visite: [
    chart('vi-type-status', 'Visite per tipologia e stato', datasets.visit, 'tipo_visita', 'visita_id',
      { color: 'stato_visita', catLabel: 'Tipologia di visita', valueLabel: 'Visite', colorLabel: 'Stato visita' }),
    heatmap('vi-nc-status', 'Non conformità per gravità e stato', datasets.nc, 'gravita',
      'stato_nc', 'nc_id', ['Gravità', 'Stato non conformità']),
    chart('vi-prescription-status', 'Prescrizioni per stato', datasets.nc, 'stato_prescrizione',
      'prescrizione_id', { catLabel: 'Stato prescrizione', valueLabel: 'Prescrizioni' })
  ]
};
const tableFields = {
  'control-tower': [
    ['responsabile', 'Responsabile'], ['data_ultima_attivita', 'Ultima attività'],
    ['classe_rischio_sla', 'Rischio SLA']
  ],
  strutture: [['indirizzo', 'Indirizzo'], ['soggetto_id', 'Soggetto']],
  mezzi: [['soggetto_denominazione', 'Soggetto titolare'], ['immatricolato_il', 'Immatricolazione'],
    ['numero_provvedimenti', 'Provvedimenti']],
  autorizzazione: [['responsabile', 'Responsabile'], ['data_ultima_attivita', 'Ultima attività'],
    ['giorni_sospensione', 'Giorni sospensione']],
  accreditamento: [['flag_integrazione_aperta', 'Integrazione aperta'],
    ['parere_data_termine', 'Termine parere'], ['parere_data_ricezione', 'Ricezione parere']],
  visite: [['data_eseguita', 'Data esecuzione'], ['ruolo_valutatore', 'Ruolo valutatore'],
    ['stato_conferma', 'Conferma incarico']]
};
function gridElement(id, column, row, span = 18, height = 13) {
  return { ElementId: id, ElementType: 'VISUAL', ColumnIndex: column, ColumnSpan: span,
    RowIndex: row, RowSpan: height, BackgroundStyle: { Visibility: 'VISIBLE', Color: '#FFFFFF' },
    BorderRadius: '8px', Padding: '14px' };
}
function addLayout(sheet, visuals) {
  const config = sheet.Layouts[0].Configuration;
  if (config.GridLayout) {
    const elements = config.GridLayout.Elements;
    let row = Math.max(...elements.map(item => item.RowIndex + item.RowSpan));
    for (let index = 0; index < visuals.length; index += 2) {
      const pair = visuals.slice(index, index + 2);
      for (let n = 0; n < pair.length; n++) elements.push(gridElement(pair[n], n * 18, row,
        pair.length === 1 ? 36 : 18));
      row += 13;
    }
  } else {
    const elements = config.FreeFormLayout.Elements;
    let y = Math.max(...elements.map(item => parseInt(item.YAxisLocation) + parseInt(item.Height))) + 12;
    for (let index = 0; index < visuals.length; index += 2) {
      const pair = visuals.slice(index, index + 2);
      for (let n = 0; n < pair.length; n++) elements.push({ ElementId: pair[n], ElementType: 'VISUAL',
        XAxisLocation: `${6 + n * 640}px`, YAxisLocation: `${y}px`,
        Width: pair.length === 1 ? '1268px' : '628px', Height: '390px',
        BackgroundStyle: { Visibility: 'VISIBLE', Color: '#FFFFFF' },
        BorderRadius: '8px', Padding: '14px' });
      y += 402;
    }
  }
}
function addTableFields(view, definition) {
  const table = definition.Sheets[2].Visuals.find(item => item.TableVisual)?.TableVisual;
  if (!table) throw new Error(`${view}: Registro assente`);
  const chart = table.ChartConfiguration;
  const values = chart.FieldWells.TableUnaggregatedFieldWells.Values;
  const ds = values[0].Column.DataSetIdentifier;
  const selected = chart.FieldOptions.SelectedFieldOptions;
  let count = 0;
  for (const [name, label] of tableFields[view]) {
    if (values.some(item => item.Column.ColumnName === name)) continue;
    if (!kind(ds, name)) { console.log(`  Campo Registro non disponibile: ${name}`); continue; }
    const id = fieldId(table.VisualId, name, 'col');
    const item = { FieldId: id, Column: col(ds, name) };
    if (kind(ds, name) === 'DATETIME') item.FormatConfiguration = {
      DateTimeFormatConfiguration: { DateTimeFormat: 'DD/MM/YYYY' } };
    values.push(item);
    selected.push({ FieldId: id, Width: '170px', CustomLabel: label });
    count++;
  }
  return count;
}
function cloneFilter(definition, original, id, sheetId, visualId, newColumn) {
  const source = definition.FilterGroups.find(item => item.FilterGroupId === original);
  assert(source, `Filtro ${original} non trovato`);
  const group = structuredClone(source);
  group.FilterGroupId = id;
  const filter = Object.values(group.Filters[0])[0];
  filter.FilterId = `${id}-filter`;
  if (newColumn) filter.Column = newColumn;
  group.ScopeConfiguration = { SelectedSheets: { SheetVisualScopingConfigurations: [
    { SheetId: sheetId, Scope: 'SELECTED_VISUALS', VisualIds: [visualId] }
  ] } };
  definition.FilterGroups.push(group);
}
function addFilters(view, definition, sheet, created) {
  const byId = new Set(created);
  const detail = sheet.SheetId;
  if (view === 'strutture') {
    if (byId.has('st-expiry-trend')) {
      cloneFilter(definition, 'st-titles-province-focus', 'st-expiry-province-focus', detail,
        'st-expiry-trend');
      const source = definition.FilterGroups.find(item => item.FilterGroupId.includes('atto-data-period'));
      assert(source, 'Filtro temporale titoli assente');
      cloneFilter(definition, source.FilterGroupId, 'st-expiry-period', detail, 'st-expiry-trend',
        col(datasets.title, 'scadenza'));
    }
    if (byId.has('st-udo-ambit-status')) cloneFilter(definition, 'st-udo-province-focus',
      'st-udo-ambit-province-focus', detail, 'st-udo-ambit-status');
  }
  const periodSources = {
    mezzi: [{ id: 'mz-provisions-trend', dataset: datasets.provision, column: 'atto_data' }],
    accreditamento: [{ id: 'ac-opinion-status', dataset: datasets.ac, column: 'parere_data_richiesta' }],
    visite: [{ id: 'vi-nc-status', dataset: datasets.nc, column: 'data_apertura' },
      { id: 'vi-prescription-status', dataset: datasets.nc, column: 'data_apertura' }]
  };
  for (const item of periodSources[view] || []) {
    if (!byId.has(item.id)) continue;
    const source = definition.FilterGroups.find(group => group.Filters.some(filter => {
      const value = Object.values(filter)[0];
      return value?.Column?.DataSetIdentifier === item.dataset &&
        value?.Column?.ColumnName === item.column && filter.TimeRangeFilter;
    }));
    if (source) cloneFilter(definition, source.FilterGroupId, `${item.id}-period`, detail, item.id);
    else {
      const template = definition.FilterGroups.find(group => group.Filters.some(filter => filter.TimeRangeFilter));
      assert(template, 'Nessun filtro temporale da usare come modello');
      cloneFilter(definition, template.FilterGroupId, `${item.id}-period`, detail, item.id,
        col(item.dataset, item.column));
    }
  }
  if (view === 'visite' && byId.has('vi-type-status')) {
    const group = definition.FilterGroups.find(item => item.FilterGroupId.includes('data-pianificata-period-az-visite-detail-detail') &&
      item.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.some(s => s.SheetId === detail));
    assert(group, 'Filtro temporale visite assente');
    cloneFilter(definition, group.FilterGroupId, 'vi-type-status-period', detail, 'vi-type-status');
  }
}
async function waitForAnalysis(id) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-analysis', ['--aws-account-id', config.accountId, '--analysis-id', id]);
    const state = result.Analysis.Status;
    if (state === 'CREATION_SUCCESSFUL' || state === 'UPDATE_SUCCESSFUL') return;
    if (state === 'CREATION_FAILED' || state === 'UPDATE_FAILED') throw new Error(`${id}: ${JSON.stringify(result.Analysis.Errors)}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`${id}: aggiornamento non terminato`);
}

for (const view of paths) {
  const analysisId = config.analyses[view];
  assert(analysisId, `Analisi ${view} non configurata`);
  const live = await aws('describe-analysis-definition', ['--aws-account-id', config.accountId,
    '--analysis-id', analysisId]);
  const definition = structuredClone(live.Definition);
  assert.equal(definition.Sheets.length, 3, `${view}: attesi tre fogli`);
  const sheet = definition.Sheets[1];
  const existing = new Set(sheet.Visuals.map(item => Object.values(item)[0].VisualId));
  const visual = additions[view].filter(item => !existing.has(Object.values(item)[0].VisualId));
  const ids = visual.map(item => Object.values(item)[0].VisualId);
  sheet.Visuals.push(...visual);
  if (ids.length) { addLayout(sheet, ids); addFilters(view, definition, sheet, ids); }
  const columns = addTableFields(view, definition);
  console.log(`${view}: ${ids.length} grafici, ${columns} colonne del Registro da aggiungere`);
  if (!ids.length && !columns) continue;
  save(`before-${view}-content.snapshot.json`, live);
  const request = save(`enrich-${view}-analysis.request.json`, {
    AwsAccountId: config.accountId, AnalysisId: analysisId, Name: live.Name,
    Definition: definition, ThemeArn: live.ThemeArn
  });
  if (!publish) continue;
  await aws('update-analysis', ['--cli-input-json', request]);
  await waitForAnalysis(analysisId);
  const verified = await aws('describe-analysis-definition', ['--aws-account-id', config.accountId,
    '--analysis-id', analysisId]);
  const verifiedIds = new Set(verified.Definition.Sheets[1].Visuals.map(item => Object.values(item)[0].VisualId));
  assert(ids.every(id => verifiedIds.has(id)), `${view}: visual non pubblicati nell’analisi`);
  console.log(`  Analisi aggiornata: ${analysisId}`);
}
if (!publish) console.log('Anteprima riuscita; usa --publish per aggiornare le analisi.');
