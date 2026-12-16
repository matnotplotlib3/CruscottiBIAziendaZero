// Due treemap native QuickSight sovrapposte: vista originale quando Provincia
// è TUTTE, confronto con ULSS attenuate quando è scelta una provincia.
// La vista originale rimane nel livello superiore, accessibile in Analyses.
// Senza --publish prepara soltanto le richieste AWS.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const region = config.region || 'eu-central-1';
const account = config.accountId;
const analysisId = config.compactAnalysisId;
const dashboardId = config.compactDashboardId;
const profile = config.awsProfile;
const publish = process.argv.includes('--publish');
const execFileAsync = promisify(execFile);

assert(account && analysisId && dashboardId && profile, 'Configurazione QuickSight incompleta');

async function aws(operation, args = []) {
  try {
    const { stdout } = await execFileAsync(cli, ['quicksight', operation, ...args,
      '--region', region, '--profile', profile, '--output', 'json'], {
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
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

const calculationName = 'ULSS presente nella provincia';
const focusExpression = "ifelse(isNull(${ProvinciaFocus}) OR ${ProvinciaFocus}='TUTTE',0,ifelse({provincia_mappa}=${ProvinciaFocus} AND (isNull(${UlssFocus}) OR ${UlssFocus}='TUTTE' OR {ulss_nome}=${UlssFocus}),1,0))";
const condition = '${ProvinciaFocus} <> "TUTTE"';
const focusSubtitle = 'Tutte le ULSS · sedi nella provincia scelta in evidenza · altre attenuate';
const focusColors = {
  Colors: [{ Color: '#E1E9EA' }, { Color: '#50BDB2' }],
  ColorFillType: 'GRADIENT'
};

function state(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-strutture`);
  assert(sheet, 'Foglio Strutture, sedi e titoli mancante');
  const baseId = `${prefix}st-ulss`;
  const focusId = `${prefix}st-ulss-province`;
  const base = sheet.Visuals.find(item => item.TreeMapVisual?.VisualId === baseId)?.TreeMapVisual;
  const focus = sheet.Visuals.find(item => item.TreeMapVisual?.VisualId === focusId)?.TreeMapVisual;
  assert(base, 'Treemap ULSS originale mancante');
  const elements = sheet.Layouts?.[0]?.Configuration?.FreeFormLayout?.Elements;
  assert(elements, 'Layout libero del secondo foglio mancante');
  const baseElement = elements.find(item => item.ElementId === baseId);
  const focusElement = elements.find(item => item.ElementId === focusId);
  assert(baseElement, 'Posizione della treemap ULSS mancante');
  const calculation = definition.CalculatedFields.find(item => item.Name === calculationName);
  const provinceScope = definition.FilterGroups.find(item => item.FilterGroupId.endsWith('st-province-focus'))
    ?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(item => item.SheetId === sheet.SheetId);
  const ulssScope = definition.FilterGroups.find(item => item.FilterGroupId.endsWith('st-ulss-focus'))
    ?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(item => item.SheetId === sheet.SheetId);
  assert(provinceScope?.VisualIds && ulssScope?.VisualIds, 'Ambiti dei filtri territoriali mancanti');
  return { sheet, base, focus, elements, baseElement, focusElement, calculation,
    provinceScope, ulssScope, baseId, focusId };
}

function corrected(definition, prefix = '') {
  const { base, focus, elements, baseElement, focusElement, calculation,
    provinceScope, ulssScope, baseId, focusId } = state(definition, prefix);
  const colorField = focus?.ChartConfiguration?.FieldWells?.TreeMapAggregatedFieldWells
    ?.Colors?.[0]?.NumericalMeasureField;
  const staticScope = definition.FilterGroups.find(item => item.FilterGroupId.endsWith('st-veneto-only'))
    ?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(item => item.SheetId.endsWith('az-strutture'));
  return Boolean(focus && focusElement && calculation?.Expression === focusExpression &&
    baseElement.Visibility === 'VISIBLE' &&
    baseElement.RenderingRules?.[0]?.Expression === condition &&
    baseElement.RenderingRules[0].ConfigurationOverrides.Visibility === 'HIDDEN' &&
    focusElement.Visibility === 'HIDDEN' &&
    focusElement.RenderingRules?.[0]?.Expression === condition &&
    focusElement.RenderingRules[0].ConfigurationOverrides.Visibility === 'VISIBLE' &&
    elements.indexOf(focusElement) < elements.indexOf(baseElement) &&
    focusElement.XAxisLocation === baseElement.XAxisLocation &&
    focusElement.YAxisLocation === baseElement.YAxisLocation &&
    focusElement.Width === baseElement.Width && focusElement.Height === baseElement.Height &&
    !provinceScope.VisualIds.includes(baseId) && !provinceScope.VisualIds.includes(focusId) &&
    !ulssScope.VisualIds.includes(baseId) && !ulssScope.VisualIds.includes(focusId) &&
    staticScope?.VisualIds?.includes(focusId) &&
    colorField?.Column?.ColumnName === calculationName &&
    colorField.AggregationFunction?.SimpleNumericalAggregation === 'MAX' &&
    focus.Subtitle?.FormatText?.PlainText === focusSubtitle &&
    JSON.stringify(focus.ChartConfiguration.ColorScale) === JSON.stringify(focusColors));
}

function patch(definition, prefix = '') {
  const before = structuredClone(definition);
  const { sheet, base, focus, elements, baseElement, focusElement, calculation,
    provinceScope, ulssScope, baseId, focusId } = state(definition, prefix);
  if (corrected(definition, prefix)) return definition;
  assert(!focus && !focusElement && !calculation, 'Treemap provinciale già presente ma incompleta');
  assert(!provinceScope.VisualIds.includes(baseId) && !ulssScope.VisualIds.includes(baseId),
    'La treemap originale non deve essere filtrata per provincia o ULSS');
  const dataset = base.ChartConfiguration.FieldWells.TreeMapAggregatedFieldWells.Groups[0]
    .CategoricalDimensionField.Column.DataSetIdentifier;
  definition.CalculatedFields.push({ DataSetIdentifier: dataset,
    Name: calculationName, Expression: focusExpression });

  const variant = JSON.parse(JSON.stringify(base).replaceAll('st-ulss-', 'st-ulss-province-'));
  variant.VisualId = focusId;
  variant.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: focusSubtitle } };
  variant.ChartConfiguration.ColorScale = structuredClone(focusColors);
  const colorField = variant.ChartConfiguration.FieldWells.TreeMapAggregatedFieldWells.Colors[0]
    .NumericalMeasureField;
  colorField.FieldId = 'st-ulss-province-focus-val';
  colorField.Column.ColumnName = calculationName;
  colorField.AggregationFunction = { SimpleNumericalAggregation: 'MAX' };
  const colorLabel = variant.ChartConfiguration.ColorLabelOptions.AxisLabelOptions[0];
  colorLabel.CustomLabel = 'ULSS nella provincia scelta';
  colorLabel.ApplyTo.FieldId = colorField.FieldId;
  colorLabel.ApplyTo.Column.ColumnName = calculationName;
  const baseVisualIndex = sheet.Visuals.findIndex(item => item.TreeMapVisual?.VisualId === baseId);
  sheet.Visuals.splice(baseVisualIndex, 0, { TreeMapVisual: variant });

  const variantElement = structuredClone(baseElement);
  variantElement.ElementId = focusId;
  variantElement.Visibility = 'HIDDEN';
  variantElement.RenderingRules = [{ Expression: condition,
    ConfigurationOverrides: { Visibility: 'VISIBLE' } }];
  baseElement.Visibility = 'VISIBLE';
  baseElement.RenderingRules = [{ Expression: condition,
    ConfigurationOverrides: { Visibility: 'HIDDEN' } }];
  // La vista standard resta sopra il segnaposto della vista condizionata
  // nell'editor; la vista focalizzata si può portare avanti solo per editarla.
  elements.splice(elements.indexOf(baseElement), 0, variantElement);

  for (const group of definition.FilterGroups) {
    if (group.FilterGroupId.endsWith('st-province-focus') || group.FilterGroupId.endsWith('st-ulss-focus')) continue;
    for (const scope of group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || []) {
      if (scope.SheetId === sheet.SheetId && scope.VisualIds?.includes(baseId)) scope.VisualIds.push(focusId);
    }
  }

  assert(corrected(definition, prefix), 'Treemap condizionata non completa');
  assert.deepEqual(definition.Sheets.filter(item => item.SheetId !== sheet.SheetId),
    before.Sheets.filter(item => item.SheetId !== sheet.SheetId), 'Altro foglio modificato');
  assert.equal(sheet.Visuals.length, before.Sheets.find(item => item.SheetId === sheet.SheetId).Visuals.length + 1);
  assert.equal(elements.length, before.Sheets.find(item => item.SheetId === sheet.SheetId)
    .Layouts[0].Configuration.FreeFormLayout.Elements.length + 1);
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
const publishedVersion = dashboardInfo.Dashboard.Version.VersionNumber;
const dashboard = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(publishedVersion)]);
assert(analysis.Definition && dashboard.Definition, 'Definizione di analisi o dashboard mancante');
const analysisDone = corrected(analysis.Definition);
const dashboardDone = corrected(dashboard.Definition, `${dashboardId}_`);
console.log(`Analisi ${analysisDone ? 'già corretta' : 'da correggere'}; dashboard v${publishedVersion} ${dashboardDone ? 'già corretta' : 'da correggere'}.`);
if (analysisDone && dashboardDone) process.exit(0);

const patchedAnalysis = patch(structuredClone(analysis.Definition));
const patchedDashboard = patch(structuredClone(dashboard.Definition), `${dashboardId}_`);
const analysisRequest = save('conditional-ulss-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn
});
const dashboardRequest = save('conditional-ulss-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name,
  Definition: patchedDashboard, ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'Treemap regionale e focus provincia in grigio'
});
if (!publish) {
  console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.');
  process.exit(0);
}

save('conditional-ulss-before.snapshot.json', { capturedAt: new Date().toISOString(),
  publishedVersion, analysis, dashboard });
if (!analysisDone) {
  await aws('update-analysis', ['--cli-input-json', analysisRequest]);
  await waitForAnalysis();
}
const verifiedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(corrected(verifiedAnalysis.Definition), 'Analisi non corretta');
if (dashboardDone) {
  console.log(`Dashboard v${publishedVersion}: correzione già pubblicata.`);
  process.exit(0);
}
const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, publishedVersion,
  'La dashboard è cambiata durante l’operazione');
const result = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const nextVersion = Number(result.VersionArn?.split('/').pop());
assert(Number.isInteger(nextVersion), 'Versione candidata della dashboard mancante');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
assert(corrected(candidate.Definition, `${dashboardId}_`), 'Dashboard non corretta nella versione candidata');
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata.`);
