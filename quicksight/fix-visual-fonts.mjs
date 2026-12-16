// Corregge solo le etichette del funnel e il valore del KPI Valutatori.
// Senza --publish esegue un controllo in sola lettura.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const account = config.accountId;
const analysisId = config.compactAnalysisId;
const dashboardId = config.compactDashboardId;
const profile = config.awsProfile;
const region = config.region || 'eu-central-1';
const publish = process.argv.includes('--publish');
const execFileAsync = promisify(execFile);

assert(account && analysisId && dashboardId && profile, 'Configurazione QuickSight incompleta');

async function aws(operation, args = []) {
  try {
    const { stdout } = await execFileAsync(cli, ['quicksight', operation, ...args, '--region', region, '--profile', profile, '--output', 'json'], {
      windowsHide: true,
      maxBuffer: 12 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' }
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}

function save(name, value) {
  const file = path.join(here, name);
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, character =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}

function visual(definition, type, id) {
  const matches = definition.Sheets.flatMap(sheet => sheet.Visuals)
    .map(item => item[type]).filter(item => item?.VisualId === id);
  assert.equal(matches.length, 1, `Visual ${id}: atteso un solo elemento`);
  return matches[0];
}

function fonts(definition, prefix = '') {
  const funnel = visual(definition, 'FunnelChartVisual', `${prefix}ct-funnel`);
  const evaluators = visual(definition, 'KPIVisual', `${prefix}vi-evaluators`);
  return {
    funnel: funnel.ChartConfiguration.DataLabelOptions?.LabelFontConfiguration?.FontSize?.Absolute || null,
    evaluators: evaluators.ChartConfiguration.KPIOptions?.PrimaryValueFontConfiguration?.FontSize?.Absolute ||
      evaluators.ChartConfiguration.KPIOptions?.PrimaryValueFontConfiguration?.FontSize?.Relative || null
  };
}

function patch(definition, prefix = '') {
  const funnel = visual(definition, 'FunnelChartVisual', `${prefix}ct-funnel`);
  const evaluators = visual(definition, 'KPIVisual', `${prefix}vi-evaluators`);
  const labels = funnel.ChartConfiguration.DataLabelOptions;
  assert(labels?.Visibility === 'VISIBLE' && labels.Position === 'INSIDE', 'Funnel non atteso');
  labels.LabelFontConfiguration = {
    ...labels.LabelFontConfiguration,
    FontSize: { Absolute: '16px' }
  };
  const options = evaluators.ChartConfiguration.KPIOptions || {};
  evaluators.ChartConfiguration.KPIOptions = {
    ...options,
    PrimaryValueDisplayType: 'ACTUAL',
    VisualLayoutOptions: options.VisualLayoutOptions || { StandardLayout: { Type: 'VERTICAL' } },
    PrimaryValueFontConfiguration: {
      ...options.PrimaryValueFontConfiguration,
      FontSize: { Relative: 'EXTRA_LARGE' }
    }
  };
  return definition;
}

function identity(definition) {
  return definition.Sheets.map(sheet => ({
    sheet: sheet.SheetId,
    visuals: sheet.Visuals.map(item => Object.values(item)[0].VisualId)
  }));
}

async function waitForAnalysis() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-analysis', ['--aws-account-id', account, '--analysis-id', analysisId]);
    const status = result.Analysis.Status;
    if (status === 'UPDATE_SUCCESSFUL' || status === 'CREATION_SUCCESSFUL') return;
    if (status?.endsWith('FAILED')) throw new Error(`Aggiornamento analisi fallito: ${status}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Analisi: attesa aggiornamento scaduta');
}

async function waitForDashboard(version) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(version)]);
    const status = result.Dashboard.Version.Status;
    if (status === 'UPDATE_SUCCESSFUL' || status === 'CREATION_SUCCESSFUL') return;
    if (status?.endsWith('FAILED')) throw new Error(`Aggiornamento dashboard fallito: ${status}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Dashboard: attesa aggiornamento scaduta');
}

const [analysis, published] = await Promise.all([
  aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', analysisId]),
  aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId])
]);
const publishedVersion = published.Dashboard.Version.VersionNumber;
const dashboard = await aws('describe-dashboard-definition', [
  '--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(publishedVersion)
]);
assert(analysis.Definition && dashboard.Definition, 'Definizioni QuickSight mancanti');
const prefix = `${dashboardId}_`;
const beforeAnalysis = fonts(analysis.Definition);
const beforeDashboard = fonts(dashboard.Definition, prefix);
console.log(`Analisi: funnel ${beforeAnalysis.funnel || 'automatico'}, Valutatori ${beforeAnalysis.evaluators || 'automatico'}`);
console.log(`Dashboard v${publishedVersion}: funnel ${beforeDashboard.funnel || 'automatico'}, Valutatori ${beforeDashboard.evaluators || 'automatico'}`);
if (publish && beforeAnalysis.funnel === '16px' && beforeAnalysis.evaluators === 'EXTRA_LARGE' &&
    beforeDashboard.funnel === '16px' && beforeDashboard.evaluators === 'EXTRA_LARGE') {
  console.log('I due visual sono già aggiornati nell’analisi e nella dashboard pubblicata.');
  process.exit(0);
}
if (!publish) {
  console.log('Anteprima riuscita; con --publish vengono impostati 16px e Extra large.');
  process.exit(0);
}

save('visual-fonts-before.snapshot.json', {
  capturedAt: new Date().toISOString(), publishedVersion,
  analysis, dashboard
});
const patchedAnalysis = patch(structuredClone(analysis.Definition));
const patchedDashboard = patch(structuredClone(dashboard.Definition), prefix);
assert.deepEqual(identity(patchedAnalysis), identity(analysis.Definition));
assert.deepEqual(identity(patchedDashboard), identity(dashboard.Definition));

const analysisRequest = save('fix-visual-fonts-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn
});
await aws('update-analysis', ['--cli-input-json', analysisRequest]);
await waitForAnalysis();
const updatedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', analysisId]);
assert.deepEqual(fonts(updatedAnalysis.Definition), { funnel: '16px', evaluators: 'EXTRA_LARGE' }, 'La correzione non risulta nell’analisi');
console.log('Analisi verificata: funnel 16px, Valutatori Extra large.');

const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, publishedVersion, 'La dashboard è stata aggiornata durante il lavoro');
const dashboardRequest = save('fix-visual-fonts-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboard.Name,
  Definition: patchedDashboard, ThemeArn: dashboard.ThemeArn,
  VersionDescription: 'Etichette funnel e KPI Valutatori leggibili'
});
const update = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const nextVersion = Number(update.VersionArn?.split('/').pop());
assert(Number.isInteger(nextVersion), 'Numero nuova versione dashboard mancante');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', [
  '--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(nextVersion)
]);
assert.deepEqual(identity(candidate.Definition), identity(dashboard.Definition), 'La struttura della dashboard candidata è cambiata');
assert.deepEqual(fonts(candidate.Definition, prefix), { funnel: '16px', evaluators: 'EXTRA_LARGE' }, 'La correzione non risulta nella dashboard candidata');
console.log(`Dashboard candidata v${nextVersion}: struttura e caratteri verificati.`);

await aws('update-dashboard-published-version', [
  '--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(nextVersion)
]);
const final = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(final.Dashboard.Version.VersionNumber, nextVersion, 'La nuova versione non risulta pubblicata');
console.log(`Dashboard v${nextVersion} pubblicata.`);
