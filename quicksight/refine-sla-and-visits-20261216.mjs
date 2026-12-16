// Una scheda SLA leggibile e una matrice delle saturazioni oltre soglia.
// Analisi e dashboard vengono aggiornate insieme. Senza --publish: anteprima.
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
const capacityDataset = 'vw_bi_valutatori_capacita_mock.csv';
const thresholdName = 'Rilevazione sopra soglia saturazione';
const thresholdExpression = 'ifelse({saturazione_percentuale} >= ${SogliaSaturazione},1,0)';
const thresholdFilter = 'az-visite-vw-bi-valutatori-capacita-mock-csv-periodo-riferimento-period';
const chartId = 'vi-capacity-threshold';
const slaExplanation = `<text-box>
  <inline color="#7b5938" font-size="17px"><b>Prossime scadenze SLA</b></inline>
  <br/>
  <inline color="#556a60" font-size="12px">Pratiche aperte, avviate nel periodo selezionato, con SLA tra oggi e il numero di giorni impostato sopra. Le scadenze già trascorse non sono incluse.</inline>
</text-box>`;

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

function findSheet(definition, prefix, id) {
  const item = definition.Sheets.find(value => value.SheetId === `${prefix}${id}`);
  assert(item, `Foglio ${id} mancante`);
  return item;
}

function grid(sheet) {
  const elements = sheet.Layouts?.[0]?.Configuration?.GridLayout?.Elements;
  assert(elements, `Griglia ${sheet.SheetId} mancante`);
  return elements;
}

function complete(definition, prefix = '') {
  const ct = findSheet(definition, prefix, 'az-control-tower');
  const visits = findSheet(definition, prefix, 'az-visite');
  const upcoming = grid(ct).find(item => item.ElementId === `${prefix}ct-sla-upcoming`);
  const dateScope = definition.FilterGroups.find(item => item.FilterGroupId === thresholdFilter)
    ?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations
    ?.find(item => item.SheetId === visits.SheetId);
  return upcoming?.ColumnSpan === 12 && upcoming.RowSpan === 6 &&
    ct.TextBoxes.some(item => item.SheetTextBoxId === 'ct-sla-explainer' && item.Content.includes('già trascorse')) &&
    visits.Visuals.some(item => item.HeatMapVisual?.VisualId === `${prefix}${chartId}`) &&
    visits.ParameterControls.some(item => item.Slider?.ParameterControlId === 'vi-saturation-threshold-control') &&
    definition.ParameterDeclarations.some(item => item.IntegerParameterDeclaration?.Name === 'SogliaSaturazione') &&
    definition.CalculatedFields.some(item => item.Name === thresholdName && item.Expression.includes('SogliaSaturazione')) &&
    dateScope?.VisualIds?.includes(`${prefix}${chartId}`);
}

function patch(definition, prefix = '') {
  if (complete(definition, prefix)) return definition;
  const ct = findSheet(definition, prefix, 'az-control-tower');
  const visits = findSheet(definition, prefix, 'az-visite');
  const ctElements = grid(ct);
  const upcoming = ct.Visuals.find(item => item.KPIVisual?.VisualId === `${prefix}ct-sla-upcoming`)?.KPIVisual;
  const upcomingElement = ctElements.find(item => item.ElementId === `${prefix}ct-sla-upcoming`);
  assert(upcoming && upcomingElement, 'Indicatore SLA esistente mancante');
  upcoming.Title.FormatText.PlainText = 'In scadenza';
  upcoming.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: 'Entro la soglia selezionata' } };
  upcoming.ChartConfiguration.KPIOptions.PrimaryValueFontConfiguration = {
    FontSize: { Absolute: '42px' }, FontColor: '#86592F'
  };
  const explainer = ct.TextBoxes.find(item => item.SheetTextBoxId === 'ct-sla-explainer');
  if (!explainer) {
    ct.TextBoxes.push({ SheetTextBoxId: 'ct-sla-explainer', Content: slaExplanation });
    ctElements.push({ ElementId: 'ct-sla-explainer', ElementType: 'TEXT_BOX',
      ColumnIndex: 0, ColumnSpan: 24, RowIndex: 7, RowSpan: 6,
      BackgroundStyle: { Visibility: 'VISIBLE', Color: '#FFF7E9' },
      BorderRadius: '8px', Padding: '18px' });
    for (const element of ctElements.filter(item => item.RowIndex >= 10 && item.ElementId !== `${prefix}ct-sla-upcoming`)) {
      element.RowIndex += 3;
    }
  } else explainer.Content = slaExplanation;
  Object.assign(upcomingElement, { ColumnIndex: 24, ColumnSpan: 12, RowIndex: 7, RowSpan: 6,
    BackgroundStyle: { Visibility: 'VISIBLE', Color: '#FCE9D6' }, Padding: '16px' });

  if (!definition.ParameterDeclarations.some(item => item.IntegerParameterDeclaration?.Name === 'SogliaSaturazione')) {
    definition.ParameterDeclarations.push({ IntegerParameterDeclaration: {
      Name: 'SogliaSaturazione', ParameterValueType: 'SINGLE_VALUED',
      DefaultValues: { StaticValues: [80] }
    } });
  }
  if (!definition.CalculatedFields.some(item => item.Name === thresholdName)) {
    definition.CalculatedFields.push({ DataSetIdentifier: capacityDataset,
      Name: thresholdName, Expression: thresholdExpression });
  }
  if (!visits.ParameterControls.some(item => item.Slider?.ParameterControlId === 'vi-saturation-threshold-control')) {
    visits.ParameterControls.push({ Slider: {
      ParameterControlId: 'vi-saturation-threshold-control', SourceParameterName: 'SogliaSaturazione',
      Title: 'Saturazione da (%)', MinimumValue: 0, MaximumValue: 100, StepSize: 5
    } });
  }
  const controls = visits.SheetControlLayouts[0].Configuration.GridLayout.Elements;
  for (const item of controls) {
    if (item.ElementId === 'az-visite-start-control') Object.assign(item, { ColumnIndex: 0, ColumnSpan: 4, RowIndex: 0 });
    if (item.ElementId === 'az-visite-end-control') Object.assign(item, { ColumnIndex: 4, ColumnSpan: 4, RowIndex: 0 });
    if (item.ElementId === 'vi-type-control') Object.assign(item, { ColumnIndex: 0, ColumnSpan: 6, RowIndex: 1 });
    if (item.ElementId === 'vi-status-control') Object.assign(item, { ColumnIndex: 6, ColumnSpan: 6, RowIndex: 1 });
  }
  if (!controls.some(item => item.ElementId === 'vi-saturation-threshold-control')) {
    controls.push({ ElementId: 'vi-saturation-threshold-control', ElementType: 'PARAMETER_CONTROL',
      ColumnIndex: 8, ColumnSpan: 4, RowIndex: 0, RowSpan: 1 });
  }
  if (!visits.Visuals.some(item => item.HeatMapVisual?.VisualId === `${prefix}${chartId}`)) {
    const visual = structuredClone(visits.Visuals.find(item => item.HeatMapVisual?.VisualId === `${prefix}vi-calendar`));
    assert(visual, 'Matrice visite di riferimento mancante');
    const heatmap = visual.HeatMapVisual;
    heatmap.VisualId = `${prefix}${chartId}`;
    heatmap.Title.FormatText.PlainText = 'Rilevazioni oltre soglia per area e mese';
    heatmap.Subtitle = { Visibility: 'VISIBLE', FormatText: {
      PlainText: 'Numero di rilevazioni valutatore-mese; la soglia si imposta nei controlli in alto'
    } };
    const fields = heatmap.ChartConfiguration.FieldWells.HeatMapAggregatedFieldWells;
    fields.Rows = [{ CategoricalDimensionField: {
      FieldId: 'vi-threshold-area', Column: { DataSetIdentifier: capacityDataset, ColumnName: 'area_territoriale' }
    } }];
    fields.Columns = [{ DateDimensionField: {
      FieldId: 'vi-threshold-month', Column: { DataSetIdentifier: capacityDataset, ColumnName: 'periodo_riferimento' },
      DateGranularity: 'MONTH', HierarchyId: 'vi-threshold-month', FormatConfiguration: { DateTimeFormat: 'MM/yyyy' }
    } }];
    fields.Values = [{ NumericalMeasureField: {
      FieldId: 'vi-threshold-count', Column: { DataSetIdentifier: capacityDataset, ColumnName: thresholdName },
      AggregationFunction: { SimpleNumericalAggregation: 'SUM' },
      FormatConfiguration: { FormatConfiguration: { NumberDisplayFormatConfiguration: {
        DecimalPlacesConfiguration: { DecimalPlaces: 0 }, NumberScale: 'NONE'
      } } }
    } }];
    heatmap.ChartConfiguration.RowLabelOptions.AxisLabelOptions = [{
      CustomLabel: 'Area territoriale', ApplyTo: { FieldId: 'vi-threshold-area',
        Column: { DataSetIdentifier: capacityDataset, ColumnName: 'area_territoriale' } }
    }];
    heatmap.ChartConfiguration.ColumnLabelOptions.AxisLabelOptions = [{
      CustomLabel: 'Mese', ApplyTo: { FieldId: 'vi-threshold-month',
        Column: { DataSetIdentifier: capacityDataset, ColumnName: 'periodo_riferimento' } }
    }];
    heatmap.ChartConfiguration.ColorScale = { Colors: [
      { Color: '#F9EEE2' }, { Color: '#E8A76E' }, { Color: '#B75E51' }
    ], ColorFillType: 'GRADIENT', NullValueColor: { Color: '#F6F1EA' } };
    heatmap.ColumnHierarchies = [{ DateTimeHierarchy: {
      HierarchyId: 'vi-threshold-month', DrillDownFilters: []
    } }];
    visits.Visuals.push(visual);
    const elements = grid(visits);
    const detail = elements.find(item => item.ElementId === `${prefix}vi-detail`);
    assert(detail?.RowIndex === 43, 'Posizione tabella visite inattesa');
    detail.RowIndex = 57;
    elements.push({ ElementId: `${prefix}${chartId}`, ElementType: 'VISUAL',
      ColumnIndex: 0, ColumnSpan: 36, RowIndex: 43, RowSpan: 14,
      BackgroundStyle: { Visibility: 'VISIBLE', Color: '#FFF9F3' },
      BorderRadius: '8px', Padding: '14px' });
  }
  const dateGroup = definition.FilterGroups.find(item => item.FilterGroupId === thresholdFilter);
  const dateScope = dateGroup?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations
    ?.find(item => item.SheetId === visits.SheetId);
  assert(dateScope?.VisualIds, 'Filtro temporale della capacita mancante');
  if (!dateScope.VisualIds.includes(`${prefix}${chartId}`)) dateScope.VisualIds.push(`${prefix}${chartId}`);
  assert(complete(definition, prefix), 'Aggiornamento incompleto');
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
const analysisDone = complete(analysis.Definition);
const dashboardDone = complete(dashboard.Definition, `${dashboardId}_`);
console.log(`Analisi ${analysisDone ? 'gia pronta' : 'da aggiornare'}; dashboard v${version} ${dashboardDone ? 'gia pronta' : 'da aggiornare'}.`);
if (analysisDone && dashboardDone) process.exit(0);
const patchedAnalysis = patch(structuredClone(analysis.Definition));
const patchedDashboard = patch(structuredClone(dashboard.Definition), `${dashboardId}_`);
const analysisRequest = save('sla-visits-analysis.request.json', { AwsAccountId: account,
  AnalysisId: analysisId, Name: analysis.Name, Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn });
const dashboardRequest = save('sla-visits-dashboard.request.json', { AwsAccountId: account,
  DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name, Definition: patchedDashboard,
  ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'Indicatore SLA leggibile e saturazione oltre soglia per area e mese' });
if (!publish) { console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.'); process.exit(0); }
save('sla-visits-before.snapshot.json', { capturedAt: new Date().toISOString(), version, analysis, dashboard });
if (!analysisDone) {
  await aws('update-analysis', ['--cli-input-json', analysisRequest]);
  await waitForAnalysis();
}
const updatedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(complete(updatedAnalysis.Definition), 'Analisi non aggiornata');
if (dashboardDone) process.exit(0);
const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, version, 'Dashboard modificata durante la pubblicazione');
const result = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const nextVersion = Number(result.VersionArn?.split('/').pop());
assert(Number.isInteger(nextVersion), 'Versione candidata mancante');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
assert(complete(candidate.Definition, `${dashboardId}_`), 'Dashboard non corretta nella versione candidata');
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata.`);
