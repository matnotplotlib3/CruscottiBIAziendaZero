// Analisi come sorgente del layout: anteprima con `node quicksight/publish-analysis.mjs`,
// pubblicazione con `node quicksight/publish-analysis.mjs --publish`.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const account = config.accountId;
const region = config.region || 'eu-central-1';
const viewIndex = process.argv.indexOf('--view');
const view = viewIndex < 0 ? null : process.argv[viewIndex + 1];
if (viewIndex >= 0 && (!view || !config.analyses?.[view] || !config.dashboards?.[view])) {
  throw new Error('Usa --view con una delle sei voci configurate in analyses e dashboards.');
}
const analysisId = view ? config.analyses[view] : config.compactAnalysisId || 'az-governance-bi-compact';
const dashboardId = view ? config.dashboards[view] : config.compactDashboardId || 'az-governance-bi-compact';
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const profile = config.awsProfile;
const publish = process.argv.includes('--publish');
const allowStructureChange = process.argv.includes('--allow-structure-change');
const candidateIndex = process.argv.indexOf('--candidate-version');
const candidateVersion = candidateIndex < 0 ? null : Number(process.argv[candidateIndex + 1]);
const execFileAsync = promisify(execFile);

if (!account || !profile || !config.userArn) throw new Error('Configura accountId, awsProfile e userArn in config.local.json.');
if (candidateIndex >= 0 && (!publish || !Number.isInteger(candidateVersion) || candidateVersion < 1)) throw new Error('Usa --candidate-version N insieme a --publish.');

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

function requestFile(name, value) {
  const file = path.join(here, name);
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, character =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, ascii);
  return `file://${file}`;
}

const sorted = values => [...values].sort();
const dashboardPrefix = `${dashboardId}_`;
const localId = value => typeof value === 'string' && value.startsWith(dashboardPrefix)
  ? value.slice(dashboardPrefix.length) : value;
function signature(definition) {
  return {
    datasets: sorted(definition.DataSetIdentifierDeclarations.map(item => `${item.Identifier}|${item.DataSetArn}`)),
    sheets: sorted(definition.Sheets.map(item => localId(item.SheetId))),
    visuals: sorted(definition.Sheets.flatMap(sheet => sheet.Visuals.map(item => {
      const [type, visual] = Object.entries(item)[0];
      return `${localId(sheet.SheetId)}|${type}|${localId(visual.VisualId)}`;
    }))),
    filters: sorted((definition.FilterGroups || []).map(item => item.FilterGroupId)),
    parameters: sorted((definition.ParameterDeclarations || []).map(item => Object.values(item)[0].Name))
  };
}

function firstDifferences(left, right, base = 'Definition', findings = []) {
  if (findings.length >= 8 || left === right) return findings;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) findings.push(`${base}.length: ${left.length} / ${right.length}`);
    for (let index = 0; index < Math.min(left.length, right.length); index++) firstDifferences(left[index], right[index], `${base}[${index}]`, findings);
  } else if (left && right && typeof left === 'object' && typeof right === 'object') {
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) firstDifferences(left[key], right[key], `${base}.${key}`, findings);
  } else {
    findings.push(`${base}: ${JSON.stringify(left)?.slice(0, 60)} / ${JSON.stringify(right)?.slice(0, 60)}`);
  }
  return findings;
}

function normalized(definition) {
  if (Array.isArray(definition)) return definition.map(normalized);
  if (typeof definition === 'string') return localId(definition);
  if (!definition || typeof definition !== 'object') return definition;
  return Object.fromEntries(Object.entries(definition)
    .filter(([key]) => key !== 'HierarchyId')
    .filter(([key, value]) => !(key === 'DrillDownFilters' && Array.isArray(value) && value.length === 0))
    .filter(([key, value]) => !(key === 'TitleOptions' && value?.Visibility === 'VISIBLE' &&
      Object.keys(value).length === 2 &&
      (Object.keys(value.FontConfiguration || {}).length === 0 ||
       (Object.keys(value.FontConfiguration || {}).length === 1 && value.FontConfiguration?.FontSize?.Relative === 'MEDIUM'))))
    .map(([key, value]) => [key, normalized(value)]));
}

async function waitForDashboard(version) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(version)]);
    const state = result.Dashboard.Version.Status;
    if (state === 'CREATION_SUCCESSFUL' || state === 'UPDATE_SUCCESSFUL') return result.Dashboard;
    if (state === 'CREATION_FAILED' || state === 'UPDATE_FAILED') throw new Error(`Dashboard versione ${version}: ${JSON.stringify(result.Dashboard.Version.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`Dashboard versione ${version}: attesa scaduta.`);
}

const analysis = await aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', analysisId]);
if (!analysis.Definition || analysis.Errors?.length) throw new Error(`Analisi non pronta: ${JSON.stringify(analysis.Errors || [])}`);
const before = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
const publishedVersion = before.Dashboard.Version.VersionNumber;
const current = await aws('describe-dashboard-definition', ['--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(publishedVersion)]);
const analysisSignature = signature(analysis.Definition);
const currentSignature = signature(current.Definition);
if (!allowStructureChange) {
  assert.deepEqual(analysisSignature.datasets, currentSignature.datasets, 'I dataset dell’analisi differiscono dalla dashboard. Verifica e usa --allow-structure-change se intenzionale.');
  assert.deepEqual(analysisSignature.sheets, currentSignature.sheets, 'Gli ID dei fogli differiscono dalla dashboard e dal frontend. Verifica e usa --allow-structure-change se intenzionale.');
  assert.deepEqual(analysisSignature.parameters, currentSignature.parameters, 'I parametri dell’analisi differiscono dalla dashboard. Verifica e usa --allow-structure-change se intenzionale.');
}
console.log(`Analisi ${analysisId}: ${analysisSignature.datasets.length} dataset, ${analysisSignature.sheets.length} fogli, ${analysisSignature.visuals.length} visual.`);
console.log(`Dashboard ${dashboardId}: versione pubblicata ${publishedVersion}.`);
const currentDifferences = firstDifferences(normalized(analysis.Definition), normalized(current.Definition));
if (currentDifferences.length) console.log(`Differenze di contenuto analisi/dashboard: ${currentDifferences.join('; ')}`);
if (!publish) {
  console.log('Anteprima riuscita. Esegui con --publish per aggiornare la dashboard dalla definizione corrente dell’analisi.');
  process.exit(0);
}

fs.writeFileSync(path.join(here, 'before-analysis-publish.snapshot.json'), JSON.stringify({
  analysisId, dashboardId, publishedVersion, capturedAt: new Date().toISOString(),
  analysisDefinition: analysis.Definition, dashboardDefinition: current.Definition
}, null, 2));
const dashboardRequest = {
  AwsAccountId: account, DashboardId: dashboardId, Name: before.Dashboard.Name,
  Definition: analysis.Definition,
  ThemeArn: analysis.ThemeArn || before.Dashboard.Version.ThemeArn,
  VersionDescription: `Pubblicato dall’analisi ${analysisId}`
};
const updated = candidateVersion ? null : await aws('update-dashboard', ['--cli-input-json', requestFile('publish-analysis-dashboard.request.json', dashboardRequest)]);
const nextVersion = candidateVersion || Number(updated.VersionArn?.split('/').pop());
if (!Number.isInteger(nextVersion)) throw new Error('Versione dashboard non restituita da QuickSight.');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
assert.deepEqual(signature(candidate.Definition), analysisSignature, 'La versione candidata non corrisponde alla struttura dell’analisi: non pubblicata.');
const differences = firstDifferences(normalized(analysis.Definition), normalized(candidate.Definition));
if (differences.length) throw new Error(`La versione ${nextVersion} non corrisponde ai contenuti dell’analisi: ${differences.join('; ')}. Non pubblicata.`);
console.log(`Dashboard versione ${nextVersion}: struttura e contenuti verificati.`);

await aws('update-dashboard-published-version', ['--aws-account-id', account, '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
const final = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(final.Dashboard.Version.VersionNumber, nextVersion, 'La dashboard non restituisce la versione appena pubblicata.');
console.log(`Pubblicata dashboard ${dashboardId}, versione ${nextVersion}, dalla definizione corrente dell’analisi.`);
