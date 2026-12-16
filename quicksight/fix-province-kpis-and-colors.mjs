// Collega tutti i KPI del secondo foglio alla provincia scelta e ripristina
// il giallo/arancio nella treemap condizionata. Senza --publish fa anteprima.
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
const account = config.accountId;
const analysisId = config.compactAnalysisId;
const dashboardId = config.compactDashboardId;
const sites = 'vw_bi_strutture_sedi_geografia.csv';
const titles = 'vw_bi_strutture_titoli_scadenze.csv';
const territorialUdo = 'az-bi-udo-provincia';
const territorialTitles = 'az-bi-titoli-provincia';
const provinceExpression = "ifelse(isNull(${ProvinciaFocus}) OR ${ProvinciaFocus}='TUTTE' OR {provincia_mappa}=${ProvinciaFocus},1,0)";
const focusColors = { Colors: [{ Color: '#E1E9EA' }, { Color: '#E0791C' }], ColorFillType: 'GRADIENT' };

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args,
      '--region', config.region, '--profile', config.awsProfile, '--output', 'json'], {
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
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}

function group(definition, id) {
  const value = definition.FilterGroups.find(item => item.FilterGroupId === id);
  assert(value, `Filtro ${id} mancante`);
  return value;
}

function visualIds(group, sheetId) {
  const scope = group.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations.find(
    item => item.SheetId === sheetId);
  assert(scope?.VisualIds, `Ambito ${group.FilterGroupId} mancante`);
  return scope.VisualIds;
}

function kpi(sheet, id) {
  const value = sheet.Visuals.find(item => item.KPIVisual?.VisualId === id)?.KPIVisual;
  assert(value, `KPI ${id} mancante`);
  return value;
}

function territory(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-strutture`);
  assert(sheet, 'Secondo foglio mancante');
  const subjects = kpi(sheet, `${prefix}st-subjects`);
  const udo = kpi(sheet, `${prefix}st-udo`);
  const titleKpi = kpi(sheet, `${prefix}st-titles`);
  const focus = sheet.Visuals.find(item => item.TreeMapVisual?.VisualId === `${prefix}st-ulss-province`)?.TreeMapVisual;
  assert(focus, 'Treemap provinciale mancante');
  return { sheet, subjects, udo, titleKpi, focus };
}

function field(kpi, kind = 'Values') {
  return kpi.ChartConfiguration.FieldWells[kind][0].NumericalMeasureField.Column;
}

function corrected(definition, prefix = '') {
  const { sheet, subjects, udo, titleKpi, focus } = territory(definition, prefix);
  const declarations = new Map(definition.DataSetIdentifierDeclarations.map(item => [item.Identifier, item.DataSetArn]));
  const provinceScope = visualIds(group(definition, 'st-province-focus'), sheet.SheetId);
  const venetoScope = visualIds(group(definition, 'st-veneto-only'), sheet.SheetId);
  const extra = [
    [territorialUdo, `${prefix}st-udo`, 'Provincia visibile UDO', 'st-udo-province-focus'],
    [territorialTitles, `${prefix}st-titles`, 'Provincia visibile titoli', 'st-titles-province-focus']
  ];
  // DescribeDashboardDefinition omette le dichiarazioni dei dataset derivati
  // che invece compaiono in Dashboard.Version.DataSetArns. Inoltre riscrive
  // i riferimenti dei campi dei dataset derivati dai nomi agli ID interni.
  const compiledExpression = provinceExpression.replace('{provincia_mappa}', '{az-provincia-mappa}');
  return field(subjects).DataSetIdentifier === sites &&
    field(udo).DataSetIdentifier === territorialUdo &&
    field(titleKpi).DataSetIdentifier === territorialTitles &&
    field(titleKpi, 'TargetValues').DataSetIdentifier === territorialTitles &&
    provinceScope.includes(`${prefix}st-subjects`) &&
    venetoScope.includes(`${prefix}st-subjects`) &&
    extra.every(([identifier, visualId, calcName, groupId]) => {
      const calc = definition.CalculatedFields.find(item => item.Name === calcName);
      const filter = definition.FilterGroups.find(item => item.FilterGroupId === groupId);
      return (prefix || declarations.get(identifier) ===
        `arn:aws:quicksight:${config.region}:${account}:dataset/${identifier}`) &&
        calc?.DataSetIdentifier === identifier &&
        [provinceExpression, compiledExpression].includes(calc.Expression) &&
        filter?.Filters?.[0]?.NumericEqualityFilter?.Column?.DataSetIdentifier === identifier &&
        filter.Filters[0].NumericEqualityFilter.Column.ColumnName === calcName &&
        visualIds(filter, sheet.SheetId).includes(visualId);
    }) &&
    definition.CalculatedFields.filter(item => item.Name.startsWith('Titoli emessi - periodo '))
      .every(item => item.DataSetIdentifier === territorialTitles) &&
    JSON.stringify(focus.ChartConfiguration.ColorScale) === JSON.stringify(focusColors);
}

function patch(definition, prefix = '') {
  if (corrected(definition, prefix)) return definition;
  const { sheet, subjects, udo, titleKpi, focus } = territory(definition, prefix);
  assert(field(subjects).ColumnName === 'soggetto_id');
  assert(field(udo).ColumnName === 'udo_id');
  assert(field(titleKpi).ColumnName === 'Titoli emessi - periodo selezionato');
  assert(field(titleKpi, 'TargetValues').ColumnName === 'Titoli emessi - periodo precedente');
  field(subjects).DataSetIdentifier = sites;
  field(udo).DataSetIdentifier = territorialUdo;
  field(titleKpi).DataSetIdentifier = territorialTitles;
  field(titleKpi, 'TargetValues').DataSetIdentifier = territorialTitles;
  for (const calc of definition.CalculatedFields.filter(item =>
    item.Name.startsWith('Titoli emessi - periodo '))) {
    assert(calc.DataSetIdentifier === titles || calc.DataSetIdentifier === territorialTitles);
    calc.DataSetIdentifier = territorialTitles;
  }
  for (const id of [territorialUdo, territorialTitles]) {
    if (!definition.DataSetIdentifierDeclarations.some(item => item.Identifier === id)) {
      definition.DataSetIdentifierDeclarations.push({ Identifier: id,
        DataSetArn: `arn:aws:quicksight:${config.region}:${account}:dataset/${id}` });
    }
  }
  for (const id of ['st-province-focus', 'st-veneto-only']) {
    const scope = visualIds(group(definition, id), sheet.SheetId);
    if (!scope.includes(`${prefix}st-subjects`)) scope.push(`${prefix}st-subjects`);
  }
  const baseFilter = group(definition, 'st-province-focus');
  for (const [identifier, visualId, calcName, filterId] of [
    [territorialUdo, `${prefix}st-udo`, 'Provincia visibile UDO', 'st-udo-province-focus'],
    [territorialTitles, `${prefix}st-titles`, 'Provincia visibile titoli', 'st-titles-province-focus']
  ]) {
    if (!definition.CalculatedFields.some(item => item.Name === calcName)) {
      definition.CalculatedFields.push({ DataSetIdentifier: identifier,
        Name: calcName, Expression: provinceExpression });
    }
    if (!definition.FilterGroups.some(item => item.FilterGroupId === filterId)) {
      const filter = structuredClone(baseFilter);
      filter.FilterGroupId = filterId;
      filter.Filters[0].NumericEqualityFilter.FilterId = `${filterId}-filter`;
      filter.Filters[0].NumericEqualityFilter.Column = { DataSetIdentifier: identifier,
        ColumnName: calcName };
      filter.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations = [{
        SheetId: sheet.SheetId, Scope: 'SELECTED_VISUALS', VisualIds: [visualId]
      }];
      definition.FilterGroups.push(filter);
    }
  }
  focus.ChartConfiguration.ColorScale = structuredClone(focusColors);
  assert(corrected(definition, prefix), 'Correzione territoriale incompleta');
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

for (const id of [territorialUdo, territorialTitles]) {
  const data = await aws('describe-data-set', ['--aws-account-id', account, '--data-set-id', id]);
  const ingestion = await aws('list-ingestions', ['--aws-account-id', account, '--data-set-id', id]);
  assert(data.DataSet?.OutputColumns?.some(item => item.Name === 'provincia_mappa'));
  assert(ingestion.Ingestions?.[0]?.IngestionStatus === 'COMPLETED', `${id}: importazione non completa`);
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
if (dashboardDone) {
  for (const id of [territorialUdo, territorialTitles]) {
    assert(dashboardInfo.Dashboard.Version.DataSetArns.includes(
      `arn:aws:quicksight:${config.region}:${account}:dataset/${id}`),
    `Dashboard: manca il dataset ${id}`);
  }
}
console.log(`Analisi ${analysisDone ? 'già corretta' : 'da correggere'}; dashboard v${publishedVersion} ${dashboardDone ? 'già corretta' : 'da correggere'}.`);
if (analysisDone && dashboardDone) process.exit(0);

const patchedAnalysis = patch(structuredClone(analysis.Definition));
const patchedDashboard = patch(structuredClone(dashboard.Definition), `${dashboardId}_`);
const analysisRequest = save('province-kpis-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn
});
const dashboardRequest = save('province-kpis-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name,
  Definition: patchedDashboard, ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'KPI provinciali sincronizzati e treemap giallo arancio'
});
if (!publish) { console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.'); process.exit(0); }

save('province-kpis-before.snapshot.json', { capturedAt: new Date().toISOString(),
  publishedVersion, analysis, dashboard });
if (!analysisDone) {
  await aws('update-analysis', ['--cli-input-json', analysisRequest]);
  await waitForAnalysis();
}
const verifiedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(corrected(verifiedAnalysis.Definition), 'Analisi non corretta');
if (dashboardDone) { console.log(`Dashboard v${publishedVersion}: già pubblicata.`); process.exit(0); }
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
const candidateStatus = await aws('describe-dashboard', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
for (const id of [territorialUdo, territorialTitles]) {
  assert(candidateStatus.Dashboard.Version.DataSetArns.includes(
    `arn:aws:quicksight:${config.region}:${account}:dataset/${id}`),
  `Dashboard candidata: manca il dataset ${id}`);
}
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata.`);
