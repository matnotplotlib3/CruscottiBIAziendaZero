// Corregge il secondo foglio free-form: più spazio ai KPI e niente espansione
// dal loro menu nel dashboard incorporato. Senza --publish non modifica AWS.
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
const offline = process.argv.includes('--offline');
const publish = process.argv.includes('--publish');
const execFileAsync = promisify(execFile);

assert(account && analysisId && dashboardId && profile, 'Configurazione QuickSight incompleta');
assert(!(offline && publish), 'Usa --offline oppure --publish');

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

const clone = value => structuredClone(value);
const kpiNames = ['st-subjects', 'st-sites', 'st-udo', 'st-titles'];

function status(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-strutture`);
  assert(sheet, 'Foglio territoriale mancante');
  const elements = sheet.Layouts?.[0]?.Configuration?.FreeFormLayout?.Elements;
  assert(elements, 'Il secondo foglio deve già usare free-form');
  const ids = kpiNames.map(name => `${prefix}${name}`);
  const kpis = ids.map(id => {
    const visual = sheet.Visuals.find(item => item.KPIVisual?.VisualId === id)?.KPIVisual;
    const element = elements.find(item => item.ElementId === id);
    assert(visual && element, `KPI ${id} mancante`);
    return { visual, element };
  });
  const map = elements.find(item => item.ElementId === `${prefix}st-province`);
  assert(map, 'Mappa provinciale mancante');
  return {
    sheet, elements, kpis, map,
    done: kpis.every(({ visual, element }) => element.Height === '180px' &&
      visual.ChartConfiguration.Interactions?.VisualMenuOption?.AvailabilityStatus === 'DISABLED') &&
      map.YAxisLocation === '288px'
  };
}

function patch(definition, prefix = '') {
  const before = clone(definition);
  const { sheet, elements, kpis, map, done } = status(definition, prefix);
  if (done) return definition;
  assert(kpis.every(({ element }) => element.Height === '138px'), 'Altezze KPI inattese');
  assert(map.YAxisLocation === '246px', 'Posizione mappa provinciale inattesa');
  for (const { visual, element } of kpis) {
    element.Height = '180px';
    const chart = visual.ChartConfiguration;
    chart.Interactions = { ...chart.Interactions,
      VisualMenuOption: { AvailabilityStatus: 'DISABLED' } };
  }
  for (const element of elements) {
    const y = parseInt(element.YAxisLocation, 10);
    if (y >= 246) element.YAxisLocation = `${y + 42}px`;
  }
  assert(status(definition, prefix).done, 'Correzione KPI incompleta');
  assert.deepEqual(definition.Sheets.filter(item => item.SheetId !== sheet.SheetId),
    before.Sheets.filter(item => item.SheetId !== sheet.SheetId), 'Altro foglio modificato');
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

if (offline) {
  const analysis = JSON.parse(fs.readFileSync(path.join(here, 'province-map-analysis.request.json'), 'utf8'));
  const dashboard = JSON.parse(fs.readFileSync(path.join(here, 'province-map-dashboard.request.json'), 'utf8'));
  patch(analysis.Definition);
  patch(dashboard.Definition, `${dashboardId}_`);
  save('territory-kpis-analysis.request.json', analysis);
  save('territory-kpis-dashboard.request.json', dashboard);
  console.log('Anteprima offline riuscita: KPI 180 px, mappe e grafici inferiori spostati di 42 px, menu KPI disabilitato.');
  process.exit(0);
}

const [analysis, dashboardInfo] = await Promise.all([
  aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', analysisId]),
  aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId])
]);
const publishedVersion = dashboardInfo.Dashboard.Version.VersionNumber;
const dashboard = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(publishedVersion)]);
assert(analysis.Definition && dashboard.Definition, 'Definizione di analisi o dashboard mancante');
const analysisDone = status(analysis.Definition).done;
const dashboardDone = status(dashboard.Definition, `${dashboardId}_`).done;
console.log(`Analisi ${analysisDone ? 'già corretta' : 'da correggere'}; dashboard v${publishedVersion} ${dashboardDone ? 'già corretta' : 'da correggere'}.`);
if (analysisDone && dashboardDone) process.exit(0);
const patchedAnalysis = patch(clone(analysis.Definition));
const patchedDashboard = patch(clone(dashboard.Definition), `${dashboardId}_`);
const analysisRequest = save('territory-kpis-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn
});
const dashboardRequest = save('territory-kpis-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name,
  Definition: patchedDashboard, ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'KPI territoriali leggibili e senza espansione'
});
if (!publish) {
  console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.');
  process.exit(0);
}

save('territory-kpis-before.snapshot.json', { capturedAt: new Date().toISOString(),
  publishedVersion, analysis, dashboard });
if (!analysisDone) {
  await aws('update-analysis', ['--cli-input-json', analysisRequest]);
  await waitForAnalysis();
}
const verifiedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(status(verifiedAnalysis.Definition).done, 'KPI non corretti nell’analisi');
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
assert(status(candidate.Definition, `${dashboardId}_`).done, 'KPI non corretti nella versione candidata');
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata.`);
