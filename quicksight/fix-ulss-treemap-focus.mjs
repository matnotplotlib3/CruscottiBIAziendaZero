// Mantiene tutte le ULSS nella treemap territoriale, conservando la scala
// cromatica leggibile quando sono tutte selezionate. Senza --publish prepara
// soltanto le richieste AWS.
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

const focusExpression = "ifelse(isNull(${UlssFocus}) OR ${UlssFocus}='TUTTE',1,ifelse({ulss_nome}=${UlssFocus},100000,1))";
const subtitle = 'Dimensione e colore = numero di sedi · la ULSS selezionata risalta';
const colors = {
  Colors: [{ Color: '#F0F063' }, { Color: '#F7E65A' }, { Color: '#E0791C' }],
  ColorFillType: 'GRADIENT'
};

function territory(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-strutture`);
  assert(sheet, 'Foglio Strutture, sedi e titoli mancante');
  const treemap = sheet.Visuals.find(item => item.TreeMapVisual?.VisualId === `${prefix}st-ulss`)?.TreeMapVisual;
  assert(treemap, 'Treemap ULSS mancante');
  const wells = treemap.ChartConfiguration.FieldWells.TreeMapAggregatedFieldWells;
  const colorField = wells.Colors?.[0]?.NumericalMeasureField;
  assert(colorField?.Column?.ColumnName === 'Intensità ULSS', 'Campo colore ULSS inatteso');
  const calculation = definition.CalculatedFields.find(item => item.Name === 'Intensità ULSS');
  assert(calculation, 'Calcolo Intensità ULSS mancante');
  const provinceGroup = definition.FilterGroups.find(item => item.FilterGroupId.endsWith('st-province-focus'));
  const provinceScope = provinceGroup?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(
    item => item.SheetId === sheet.SheetId);
  assert(provinceScope?.VisualIds, 'Ambito del filtro Provincia mancante');
  const ulssGroup = definition.FilterGroups.find(item => item.FilterGroupId.endsWith('st-ulss-focus'));
  const ulssScope = ulssGroup?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(
    item => item.SheetId === sheet.SheetId);
  assert(ulssScope?.VisualIds && !ulssScope.VisualIds.includes(treemap.VisualId),
    'La treemap non deve essere filtrata dalla ULSS selezionata');
  return { sheet, treemap, colorField, calculation, provinceGroup, provinceScope };
}

function corrected(definition, prefix = '') {
  const { treemap, colorField, calculation, provinceScope } = territory(definition, prefix);
  return !provinceScope.VisualIds.includes(treemap.VisualId) &&
    calculation.Expression === focusExpression &&
    colorField.AggregationFunction?.SimpleNumericalAggregation === 'SUM' &&
    treemap.Subtitle?.FormatText?.PlainText === subtitle &&
    treemap.ChartConfiguration.ColorLabelOptions?.AxisLabelOptions?.[0]?.CustomLabel === 'Numero sedi / ULSS evidenziata' &&
    JSON.stringify(treemap.ChartConfiguration.ColorScale) === JSON.stringify(colors);
}

function patch(definition, prefix = '') {
  const before = structuredClone(definition);
  const { sheet, treemap, colorField, calculation, provinceGroup, provinceScope } = territory(definition, prefix);
  if (corrected(definition, prefix)) return definition;
  provinceScope.VisualIds = provinceScope.VisualIds.filter(id => id !== treemap.VisualId);
  calculation.Expression = focusExpression;
  colorField.AggregationFunction = { SimpleNumericalAggregation: 'SUM' };
  treemap.ChartConfiguration.ColorScale = structuredClone(colors);
  treemap.ChartConfiguration.ColorLabelOptions.AxisLabelOptions[0].CustomLabel = 'Numero sedi / ULSS evidenziata';
  treemap.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: subtitle } };
  assert(corrected(definition, prefix), 'Treemap ULSS non corretta');
  assert.deepEqual(definition.Sheets.filter(item => item.SheetId !== sheet.SheetId),
    before.Sheets.filter(item => item.SheetId !== sheet.SheetId), 'Altro foglio modificato');
  assert.deepEqual(definition.FilterGroups.filter(item => item.FilterGroupId !== provinceGroup.FilterGroupId),
    before.FilterGroups.filter(item => item.FilterGroupId !== provinceGroup.FilterGroupId),
    'Altro filtro modificato');
  assert.deepEqual(definition.CalculatedFields.filter(item => item.Name !== calculation.Name),
    before.CalculatedFields.filter(item => item.Name !== calculation.Name),
    'Altro calcolo modificato');
  return definition;
}

async function waitForAnalysis() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-analysis', ['--aws-account-id', account, '--analysis-id', analysisId]);
    const state = result.Analysis.Status;
    if (state === 'UPDATE_SUCCESSFUL' || state === 'CREATION_SUCCESSFUL') return;
    if (state?.endsWith('FAILED')) throw new Error(`Analisi: ${state} ${JSON.stringify(result.Analysis.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Analisi: attesa scaduta');
}

async function waitForDashboard(version) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-dashboard', ['--aws-account-id', account,
      '--dashboard-id', dashboardId, '--version-number', String(version)]);
    const state = result.Dashboard.Version.Status;
    if (state === 'UPDATE_SUCCESSFUL' || state === 'CREATION_SUCCESSFUL') return;
    if (state?.endsWith('FAILED')) throw new Error(`Dashboard v${version}: ${state} ${JSON.stringify(result.Dashboard.Version.Errors || [])}`);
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
const analysisRequest = save('ulss-treemap-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn
});
const dashboardRequest = save('ulss-treemap-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name,
  Definition: patchedDashboard, ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'Treemap ULSS completa con selezione evidenziata'
});
if (!publish) {
  console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.');
  process.exit(0);
}

save('ulss-treemap-before.snapshot.json', { capturedAt: new Date().toISOString(),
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
