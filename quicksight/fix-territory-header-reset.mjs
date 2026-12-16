// Corregge il titolo e il ripristino della selezione provinciale nel secondo foglio.
// Legge le definizioni correnti: senza --publish prepara soltanto le richieste.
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

function territory(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-strutture`);
  assert(sheet, 'Foglio Strutture, sedi e titoli mancante');
  const elements = sheet.Layouts?.[0]?.Configuration?.FreeFormLayout?.Elements;
  assert(elements, 'Layout libero del secondo foglio mancante');
  const header = elements.find(item => item.ElementId.endsWith('az-strutture-header'));
  assert(header?.ElementType === 'TEXT_BOX', 'Titolo del secondo foglio mancante');
  const provinceMap = sheet.Visuals.find(item => item.FilledMapVisual?.VisualId === `${prefix}st-province`)?.FilledMapVisual;
  assert(provinceMap, 'Mappa provinciale mancante');
  const provinceAction = provinceMap.Actions?.find(item => item.CustomActionId === 'st-province-province-filter' ||
    item.CustomActionId === `${prefix}st-province-province-filter`);
  assert(provinceAction?.Trigger === 'DATA_POINT_CLICK', 'Azione di selezione provincia mancante');
  const control = sheet.ParameterControls?.find(item => item.Dropdown?.SourceParameterName === 'ProvinciaFocus')?.Dropdown;
  assert(control?.SelectableValues?.Values?.includes('TUTTE'), 'Controllo Provincia/TUTTE mancante');
  const ulssControl = sheet.ParameterControls?.find(item => item.Dropdown?.SourceParameterName === 'UlssFocus')?.Dropdown;
  assert(ulssControl?.SelectableValues?.Values?.includes('TUTTE'), 'Controllo ULSS/TUTTE mancante');
  const focusFilter = definition.FilterGroups.find(item => item.FilterGroupId.endsWith('st-province-focus'));
  assert(focusFilter, 'Filtro provinciale mancante');
  const provinceCalculation = definition.CalculatedFields.find(item => item.Name === 'Provincia visibile');
  const ulssCalculation = definition.CalculatedFields.find(item => item.Name === 'ULSS visibile');
  assert(provinceCalculation && ulssCalculation, 'Calcoli di visibilità territoriale mancanti');
  const scope = focusFilter.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(
    item => item.SheetId === sheet.SheetId);
  assert(scope?.VisualIds, 'Ambito del filtro provinciale mancante');
  const mapElement = elements.find(item => item.ElementId === provinceMap.VisualId);
  assert(mapElement, 'Posizione mappa provinciale mancante');
  return { sheet, elements, header, provinceMap, provinceAction, control, ulssControl, scope, mapElement,
    provinceCalculation, ulssCalculation };
}

function corrected(definition, prefix = '') {
  const { header, provinceMap, provinceAction, control, ulssControl, scope, mapElement,
    provinceCalculation, ulssCalculation } = territory(definition, prefix);
  return header.Height === '112px' && mapElement.YAxisLocation === '352px' &&
    provinceAction.ActionOperations.some(item => item.NavigationOperation) &&
    provinceAction.ActionOperations.some(item => item.SetParametersOperation) &&
    control.DisplayOptions?.SelectAllOptions?.Visibility === 'HIDDEN' &&
    ulssControl.DisplayOptions?.SelectAllOptions?.Visibility === 'HIDDEN' &&
    provinceCalculation.Expression.startsWith('ifelse(isNull(${ProvinciaFocus}) OR ') &&
    ulssCalculation.Expression.startsWith('ifelse(isNull(${UlssFocus}) OR ') &&
    !scope.VisualIds.includes(provinceMap.VisualId);
}

function patch(definition, prefix = '') {
  const before = structuredClone(definition);
  const { sheet, elements, header, provinceMap, provinceAction, control, ulssControl, scope,
    provinceCalculation, ulssCalculation } = territory(definition, prefix);
  if (corrected(definition, prefix)) return definition;

  if (header.Height === '48px') {
    header.Height = '112px';
    for (const element of elements.filter(item => item !== header)) {
      const y = parseInt(element.YAxisLocation, 10);
      assert(Number.isInteger(y) && y >= 54, `Posizione inattesa: ${element.ElementId}`);
      element.YAxisLocation = `${y + 64}px`;
    }
  } else {
    assert.equal(header.Height, '112px', 'Altezza del titolo inattesa');
  }

  // QuickSight richiede NavigationOperation prima di SetParametersOperation.
  // La scelta TUTTE resta esplicita, senza la seconda opzione "Seleziona tutto".
  assert(provinceAction.ActionOperations.some(item => item.NavigationOperation) &&
    provinceAction.ActionOperations.some(item => item.SetParametersOperation),
  'Operazione parametro ProvinciaFocus inattesa');
  control.DisplayOptions ??= {};
  control.DisplayOptions.SelectAllOptions = { Visibility: 'HIDDEN' };
  ulssControl.DisplayOptions ??= {};
  ulssControl.DisplayOptions.SelectAllOptions = { Visibility: 'HIDDEN' };
  scope.VisualIds = scope.VisualIds.filter(id => id !== provinceMap.VisualId);
  for (const [calculation, parameter] of [[provinceCalculation, 'ProvinciaFocus'],
    [ulssCalculation, 'UlssFocus']]) {
    const reference = '${' + parameter + '}';
    const marker = `ifelse(${reference}='TUTTE' OR `;
    if (calculation.Expression.startsWith(marker)) {
      calculation.Expression = calculation.Expression.replace(marker,
        `ifelse(isNull(${reference}) OR ${reference}='TUTTE' OR `);
    } else {
      assert(calculation.Expression.startsWith(`ifelse(isNull(${reference}) OR `),
        `Calcolo ${calculation.Name} inatteso`);
    }
  }

  assert(corrected(definition, prefix), 'Correzione territoriale incompleta');
  assert.deepEqual(definition.Sheets.filter(item => item.SheetId !== sheet.SheetId),
    before.Sheets.filter(item => item.SheetId !== sheet.SheetId), 'Altro foglio modificato');
  assert.deepEqual(definition.FilterGroups.filter(item => !item.FilterGroupId.endsWith('st-province-focus')),
    before.FilterGroups.filter(item => !item.FilterGroupId.endsWith('st-province-focus')),
    'Altro filtro modificato');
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
const analysisRequest = save('territory-header-reset-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn
});
const dashboardRequest = save('territory-header-reset-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name,
  Definition: patchedDashboard, ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'Titolo territoriale leggibile e ripristino provincia'
});
if (!publish) {
  console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.');
  process.exit(0);
}

save('territory-header-reset-before.snapshot.json', { capturedAt: new Date().toISOString(),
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
