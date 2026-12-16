// Aggiorna i controlli nativi dei sei fogli mantenendo analisi e dashboard allineate.
// Senza --publish prepara e verifica solo le richieste.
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
const { accountId: account, compactAnalysisId: analysisId, compactDashboardId: dashboardId } = config;
const controlTowerDataset = 'vw_bi_control_tower_sintesi_mock.csv';
const transportDataset = 'vw_bi_mezzi_anagrafica.csv';
const slaCalc = 'Pratiche aperte con SLA entro soglia';
const slaExpression = "ifelse({data_avvio} >= ${DataInizio} AND {data_avvio} < ${DataFine} AND {Pratica aperta}=1 AND dateDiff(truncDate('DD',now()),truncDate('DD',{data_scadenza_sla}),'DD') >= 0 AND dateDiff(truncDate('DD',now()),truncDate('DD',{data_scadenza_sla}),'DD') <= ${SlaGiorni},1,0)";
const kmCalc = 'Mezzo entro chilometri selezionati';
const kmExpression = 'ifelse(${KmMassimi}=400000,1,ifelse(isNull({km}),0,ifelse({km} <= ${KmMassimi},1,0)))';

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args,
      '--region', config.region, '--profile', config.awsProfile, '--output', 'json'], {
      windowsHide: true, maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' }
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}

function save(name, value) {
  const file = path.join(here, name);
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}

function visual(sheet, type, id) {
  const value = sheet.Visuals.find(item => item[type]?.VisualId === id)?.[type];
  assert(value, `Visual ${id} mancante`);
  return value;
}

function sheet(definition, prefix, id) {
  const value = definition.Sheets.find(item => item.SheetId === `${prefix}${id}`);
  assert(value, `Foglio ${id} mancante`);
  return value;
}

function compactControls(target, id, prefix) {
  const controls = target.SheetControlLayouts?.[0]?.Configuration?.GridLayout?.Elements;
  assert(controls, `Layout controlli ${id} mancante`);
  const start = `${id}-start-control`;
  const end = `${id}-end-control`;
  const positions = id === 'az-control-tower' ? [
    [start, 0, 4, 0], [end, 4, 4, 0], ['ct-sla-days-control', 8, 4, 0],
    ['ct-type-control', 0, 6, 1], ['ct-status-control', 6, 6, 1]
  ] : id === 'az-mezzi' ? [
    ['mz-plate-search-control', 0, 4, 0], [start, 4, 4, 0], [end, 8, 4, 0],
    ['mz-km-range-control', 0, 4, 1], ['mz-type-filter-control', 4, 4, 1],
    ['mz-status-filter-control', 8, 4, 1]
  ] : [
    [start, 0, 3, 0], [end, 3, 3, 0],
    [id === 'az-strutture' ? 'st-province-parameter-control' :
      id === 'az-autorizzazione' ? 'au-office-control' :
      id === 'az-accreditamento' ? 'ac-request-type-control' : 'vi-type-control', 6, 3, 0],
    [id === 'az-strutture' ? 'st-ulss-parameter-control' :
      id === 'az-autorizzazione' ? 'au-phase-control' :
      id === 'az-accreditamento' ? 'ac-status-control' : 'vi-status-control', 9, 3, 0]
  ];
  const expected = new Set(positions.map(item => item[0]));
  for (const [controlId, column, span, row] of positions) {
    let element = controls.find(item => item.ElementId === controlId);
    if (!element) {
      assert(controlId === 'ct-sla-days-control' || controlId === 'mz-km-range-control');
      element = { ElementId: controlId, ElementType: 'PARAMETER_CONTROL' };
      controls.push(element);
    }
    Object.assign(element, { ColumnIndex: column, ColumnSpan: span, RowIndex: row, RowSpan: 1 });
  }
  assert(controls.length === expected.size && controls.every(item => expected.has(item.ElementId)),
    `${id}: controlli inattesi`);
  for (const control of target.ParameterControls || []) {
    const value = Object.values(control)[0];
    if (value.SourceParameterName === 'DataInizio') value.Title = 'Dal';
    if (value.SourceParameterName === 'DataFine') value.Title = 'Prima del';
  }
}

function patch(definition, prefix = '') {
  const ct = sheet(definition, prefix, 'az-control-tower');
  const mz = sheet(definition, prefix, 'az-mezzi');
  const existing = definition.ParameterDeclarations.find(item => item.IntegerParameterDeclaration?.Name === 'SlaGiorni');
  if (!existing) definition.ParameterDeclarations.push({ IntegerParameterDeclaration: {
    Name: 'SlaGiorni', ParameterValueType: 'SINGLE_VALUED', DefaultValues: { StaticValues: [30] }
  } });
  if (!definition.ParameterDeclarations.some(item => item.IntegerParameterDeclaration?.Name === 'KmMassimi')) {
    definition.ParameterDeclarations.push({ IntegerParameterDeclaration: {
      Name: 'KmMassimi', ParameterValueType: 'SINGLE_VALUED', DefaultValues: { StaticValues: [400000] }
    } });
  }
  if (!definition.CalculatedFields.some(item => item.Name === slaCalc)) {
    definition.CalculatedFields.push({ DataSetIdentifier: controlTowerDataset,
      Name: slaCalc, Expression: slaExpression });
  }
  const kmField = definition.CalculatedFields.find(item => item.Name === kmCalc);
  if (kmField) kmField.Expression = kmExpression;
  else definition.CalculatedFields.push({ DataSetIdentifier: transportDataset,
    Name: kmCalc, Expression: kmExpression });
  if (!ct.ParameterControls.some(item => item.Slider?.ParameterControlId === 'ct-sla-days-control')) {
    ct.ParameterControls.push({ Slider: { ParameterControlId: 'ct-sla-days-control',
      SourceParameterName: 'SlaGiorni', Title: 'SLA entro (giorni)',
      MinimumValue: 0, MaximumValue: 90, StepSize: 5 } });
  }
  if (!ct.Visuals.some(item => item.KPIVisual?.VisualId === `${prefix}ct-sla-upcoming`)) {
    const template = structuredClone(visual(ct, 'KPIVisual', `${prefix}ct-risk`));
    template.VisualId = `${prefix}ct-sla-upcoming`;
    template.Title.FormatText.PlainText = 'Scadenze nei prossimi giorni';
    template.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: 'Pratiche aperte nel periodo selezionato' } };
    const chart = template.ChartConfiguration;
    chart.FieldWells.Values[0].NumericalMeasureField.FieldId = 'ct-sla-upcoming-val';
    chart.FieldWells.Values[0].NumericalMeasureField.Column.ColumnName = slaCalc;
    chart.FieldWells.TargetValues = [];
    chart.KPIOptions = { PrimaryValueDisplayType: 'ACTUAL',
      PrimaryValueFontConfiguration: { FontSize: { Absolute: '30px' } },
      VisualLayoutOptions: { StandardLayout: { Type: 'VERTICAL' } } };
    ct.Visuals.push({ KPIVisual: template });
    const grid = ct.Layouts[0].Configuration.GridLayout.Elements;
    grid.push({ ElementId: `${prefix}ct-sla-upcoming`, ElementType: 'VISUAL',
      ColumnIndex: 0, ColumnSpan: 36, RowIndex: 7, RowSpan: 3,
      BackgroundStyle: { Visibility: 'VISIBLE', Color: '#FFF1E2' },
      BorderRadius: '8px', Padding: '10px' });
  }
  if (!definition.FilterGroups.some(item => item.FilterGroupId === 'mz-km-range')) {
    definition.FilterGroups.push({ FilterGroupId: 'mz-km-range', Status: 'ENABLED',
      CrossDataset: 'SINGLE_DATASET', Filters: [{ NumericEqualityFilter: {
        FilterId: 'mz-km-range-filter', Column: { DataSetIdentifier: transportDataset, ColumnName: kmCalc },
        Value: 1, MatchOperator: 'EQUALS', NullOption: 'NON_NULLS_ONLY'
      } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{
        SheetId: mz.SheetId, Scope: 'SELECTED_VISUALS', VisualIds: [
          'mz-total', 'mz-active', 'mz-km', 'mz-titles', 'mz-types', 'mz-mileage',
          'mz-territory', 'mz-brand', 'mz-detail'
        ].map(id => `${prefix}${id}`)
      }] } } });
  }
  if (!mz.ParameterControls.some(item => item.Slider?.ParameterControlId === 'mz-km-range-control')) {
    mz.ParameterControls.push({ Slider: { ParameterControlId: 'mz-km-range-control',
      SourceParameterName: 'KmMassimi', Title: 'Km massimi',
      MinimumValue: 0, MaximumValue: 400000, StepSize: 10000 } });
  }
  for (const id of ['az-control-tower', 'az-strutture', 'az-mezzi',
    'az-autorizzazione', 'az-accreditamento', 'az-visite']) {
    compactControls(sheet(definition, prefix, id), id, prefix);
  }
  return definition;
}

async function waitForAnalysis() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-analysis', ['--aws-account-id', account, '--analysis-id', analysisId]);
    const status = result.Analysis.Status;
    if (status === 'UPDATE_SUCCESSFUL' || status === 'CREATION_SUCCESSFUL') return;
    if (status?.endsWith('FAILED')) throw new Error(`Analisi: ${status} ${JSON.stringify(result.Analysis.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Analisi: attesa scaduta');
}

async function waitForDashboard(version) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-dashboard', ['--aws-account-id', account,
      '--dashboard-id', dashboardId, '--version-number', String(version)]);
    const status = result.Dashboard.Version.Status;
    if (status === 'UPDATE_SUCCESSFUL' || status === 'CREATION_SUCCESSFUL') return;
    if (status?.endsWith('FAILED')) throw new Error(`Dashboard v${version}: ${status} ${JSON.stringify(result.Dashboard.Version.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`Dashboard v${version}: attesa scaduta`);
}

const [analysis, dashboardInfo] = await Promise.all([
  aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', analysisId]),
  aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId])
]);
const version = dashboardInfo.Dashboard.Version.VersionNumber;
const dashboard = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(version)]);
assert(analysis.Definition && dashboard.Definition, 'Definizione di analisi o dashboard mancante');
const patchedAnalysis = patch(structuredClone(analysis.Definition));
const patchedDashboard = patch(structuredClone(dashboard.Definition), `${dashboardId}_`);
const analysisRequest = save('ui-controls-analysis.request.json', { AwsAccountId: account,
  AnalysisId: analysisId, Name: analysis.Name, Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn });
const dashboardRequest = save('ui-controls-dashboard.request.json', { AwsAccountId: account,
  DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name, Definition: patchedDashboard,
  ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'Controlli compatti, soglia SLA e chilometri massimi dei mezzi' });
console.log(`Pronte analisi e dashboard v${version}; 6 barre filtri, soglia SLA, chilometri massimi.`);
if (!publish) process.exit(0);
save('ui-controls-before.snapshot.json', { capturedAt: new Date().toISOString(), version, analysis, dashboard });
await aws('update-analysis', ['--cli-input-json', analysisRequest]);
await waitForAnalysis();
const updatedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(updatedAnalysis.Definition.Sheets.find(item => item.SheetId === 'az-control-tower')
  ?.Visuals.some(item => item.KPIVisual?.VisualId === 'ct-sla-upcoming'));
const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, version, 'Dashboard modificata durante la pubblicazione');
const result = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const nextVersion = Number(result.VersionArn?.split('/').pop());
assert(Number.isInteger(nextVersion), 'Versione candidata mancante');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
assert(candidate.Definition.Sheets.find(item => item.SheetId === `${dashboardId}_az-control-tower`)
  ?.Visuals.some(item => item.KPIVisual?.VisualId === `${dashboardId}_ct-sla-upcoming`));
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata.`);
