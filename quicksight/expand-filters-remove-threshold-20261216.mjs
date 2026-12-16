// Mostra i filtri QuickSight all'apertura e rimuove la matrice di saturazione
// rifiutata, insieme al suo cursore e ai campi non più usati.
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
const chartId = 'vi-capacity-threshold';
const controlId = 'vi-saturation-threshold-control';
const dateFilterId = 'az-visite-vw-bi-valutatori-capacita-mock-csv-periodo-riferimento-period';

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

function visits(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-visite`);
  assert(sheet, 'Foglio Visite e valutatori mancante');
  return sheet;
}

function clean(definition, prefix = '') {
  const sheet = visits(definition, prefix);
  const elements = sheet.Layouts?.[0]?.Configuration?.GridLayout?.Elements;
  const controls = sheet.SheetControlLayouts?.[0]?.Configuration?.GridLayout?.Elements;
  assert(elements && controls, 'Layout visite mancante');
  return !sheet.Visuals.some(item => item.HeatMapVisual?.VisualId === `${prefix}${chartId}`) &&
    !elements.some(item => item.ElementId === `${prefix}${chartId}`) &&
    !sheet.ParameterControls.some(item => item.Slider?.ParameterControlId === controlId) &&
    !controls.some(item => item.ElementId === controlId) &&
    !definition.ParameterDeclarations.some(item => item.IntegerParameterDeclaration?.Name === 'SogliaSaturazione') &&
    !definition.CalculatedFields.some(item => item.Name === 'Rilevazione sopra soglia saturazione') &&
    elements.find(item => item.ElementId === `${prefix}vi-detail`)?.RowIndex === 43 &&
    controls.every(item => item.RowIndex === 0);
}

function patch(definition, prefix = '') {
  const sheet = visits(definition, prefix);
  sheet.Visuals = sheet.Visuals.filter(item => item.HeatMapVisual?.VisualId !== `${prefix}${chartId}`);
  const elements = sheet.Layouts[0].Configuration.GridLayout.Elements;
  sheet.Layouts[0].Configuration.GridLayout.Elements = elements.filter(item => item.ElementId !== `${prefix}${chartId}`);
  const detail = elements.find(item => item.ElementId === `${prefix}vi-detail`);
  assert(detail?.RowIndex === 57 || detail?.RowIndex === 43, 'Posizione tabella visite inattesa');
  detail.RowIndex = 43;
  sheet.ParameterControls = sheet.ParameterControls.filter(item => item.Slider?.ParameterControlId !== controlId);
  const controls = sheet.SheetControlLayouts[0].Configuration.GridLayout.Elements;
  sheet.SheetControlLayouts[0].Configuration.GridLayout.Elements = controls.filter(item => item.ElementId !== controlId);
  const order = ['az-visite-start-control', 'az-visite-end-control', 'vi-type-control', 'vi-status-control'];
  for (const [index, id] of order.entries()) {
    const element = controls.find(item => item.ElementId === id);
    assert(element, `Controllo ${id} mancante`);
    Object.assign(element, { ColumnIndex: index * 3, ColumnSpan: 3, RowIndex: 0, RowSpan: 1 });
  }
  definition.ParameterDeclarations = definition.ParameterDeclarations.filter(
    item => item.IntegerParameterDeclaration?.Name !== 'SogliaSaturazione');
  definition.CalculatedFields = definition.CalculatedFields.filter(
    item => item.Name !== 'Rilevazione sopra soglia saturazione');
  const dateGroup = definition.FilterGroups.find(item => item.FilterGroupId === dateFilterId);
  const scope = dateGroup?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations
    ?.find(item => item.SheetId === sheet.SheetId);
  assert(scope?.VisualIds, 'Filtro temporale dei valutatori mancante');
  scope.VisualIds = scope.VisualIds.filter(id => id !== `${prefix}${chartId}`);
  assert(clean(definition, prefix), 'Rimozione della matrice incompleta');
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
const analysisDone = clean(analysis.Definition);
const dashboardDone = clean(dashboard.Definition, `${dashboardId}_`);
console.log(`Analisi ${analysisDone ? 'senza matrice' : 'da pulire'}; dashboard v${version} ${dashboardDone ? 'senza matrice' : 'da pulire'}.`);
if (analysisDone && dashboardDone && dashboardInfo.Dashboard.Version.Description?.includes('Filtri aperti')) process.exit(0);
const patchedAnalysis = patch(structuredClone(analysis.Definition));
const patchedDashboard = patch(structuredClone(dashboard.Definition), `${dashboardId}_`);
const analysisRequest = save('filters-visible-analysis.request.json', { AwsAccountId: account,
  AnalysisId: analysisId, Name: analysis.Name, Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn });
const dashboardRequest = save('filters-visible-dashboard.request.json', { AwsAccountId: account,
  DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name, Definition: patchedDashboard,
  ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  DashboardPublishOptions: { SheetControlsOption: { VisibilityState: 'EXPANDED' } },
  VersionDescription: 'Filtri aperti e matrice saturazione rimossa' });
if (!publish) { console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.'); process.exit(0); }
save('filters-visible-before.snapshot.json', { capturedAt: new Date().toISOString(), version, analysis, dashboard });
if (!analysisDone) {
  await aws('update-analysis', ['--cli-input-json', analysisRequest]);
  await waitForAnalysis();
}
const updatedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(clean(updatedAnalysis.Definition), 'Analisi non pulita');
const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, version, 'Dashboard modificata durante la pubblicazione');
const result = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const nextVersion = Number(result.VersionArn?.split('/').pop());
assert(Number.isInteger(nextVersion), 'Versione candidata mancante');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
assert(clean(candidate.Definition, `${dashboardId}_`), 'Dashboard non pulita nella versione candidata');
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata con filtri aperti.`);
