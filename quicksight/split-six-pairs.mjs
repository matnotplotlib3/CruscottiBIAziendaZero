// Crea sei analisi modificabili e sei dashboard private dalla definizione corrente.
// Anteprima: node quicksight/split-six-pairs.mjs
// Creazione: node quicksight/split-six-pairs.mjs --publish
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { analysisOwnerActions, dashboardOwnerActions } from './owner-permissions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const run = promisify(execFile);
const publish = process.argv.includes('--publish');
const account = config.accountId;
const originalAnalysisId = config.compactAnalysisId;
const originalDashboardId = config.compactDashboardId;
const sections = [
  { view: 'control-tower', sheet: 'az-control-tower', asset: 'az-bi-control-tower', name: 'Control Tower' },
  { view: 'strutture', sheet: 'az-strutture', asset: 'az-bi-strutture-titoli', name: 'Strutture e titoli' },
  { view: 'mezzi', sheet: 'az-mezzi', asset: 'az-bi-trasporto-soccorso', name: 'Trasporto e Soccorso' },
  { view: 'autorizzazione', sheet: 'az-autorizzazione', asset: 'az-bi-autorizzazione', name: 'Autorizzazione' },
  { view: 'accreditamento', sheet: 'az-accreditamento', asset: 'az-bi-accreditamento', name: 'Accreditamento' },
  { view: 'visite', sheet: 'az-visite', asset: 'az-bi-visite-valutatori', name: 'Visite e valutatori' }
];

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args, '--region', config.region || 'eu-central-1',
      '--profile', config.awsProfile, '--output', 'json'], { windowsHide: true, maxBuffer: 24 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' } });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}

function save(name, value) {
  const file = path.join(here, name);
  // La CLI di Windows legge sempre il file con la stessa codifica.
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7f]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}

const visualId = item => Object.values(item)[0].VisualId;
const clone = value => structuredClone(value);
const scopeList = group => group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || [];

function adjustRegisterLayout(sheet, tableId, replacements) {
  for (const layout of sheet.Layouts || []) {
    const grid = layout.Configuration?.GridLayout;
    const free = layout.Configuration?.FreeFormLayout;
    const elements = grid?.Elements || free?.Elements || [];
    const kept = elements.filter(element => element.ElementType !== 'VISUAL' || element.ElementId === tableId);
    for (const element of kept) {
      element.ElementId = replacements.get(element.ElementId) || element.ElementId;
      if (element.ElementId === tableId && grid) {
        element.RowIndex = 2;
        element.RowSpan = 20;
        element.ColumnIndex = 0;
        element.ColumnSpan = 36;
      }
      if (element.ElementId === tableId && free) {
        element.YAxisLocation = '130px';
        element.Height = '650px';
      }
    }
    if (grid) grid.Elements = kept;
    if (free) free.Elements = kept;
  }
  for (const layout of sheet.SheetControlLayouts || []) {
    for (const element of layout.Configuration?.GridLayout?.Elements || []) {
      element.ElementId = replacements.get(element.ElementId) || element.ElementId;
    }
  }
}

function splitDetail(detail) {
  const table = detail.Visuals.filter(visual => Object.hasOwn(visual, 'TableVisual'));
  assert.equal(table.length, 1, `${detail.SheetId}: attesa una sola tabella`);
  const tableId = visualId(table[0]);
  const register = clone(detail);
  register.SheetId = `${detail.SheetId}-registro`;
  register.Name = detail.Name.replace('Dettaglio', 'Registro');
  register.Visuals = table;

  const replacements = new Map();
  for (const text of register.TextBoxes || []) {
    const old = text.SheetTextBoxId;
    text.SheetTextBoxId = `${old}-registro`;
    text.Content = text.Content.replaceAll('Dettaglio', 'Registro');
    replacements.set(old, text.SheetTextBoxId);
  }
  for (const control of register.ParameterControls || []) {
    const value = Object.values(control)[0];
    const old = value.ParameterControlId;
    value.ParameterControlId = `${old}-registro`;
    replacements.set(old, value.ParameterControlId);
  }
  for (const control of register.FilterControls || []) {
    const value = Object.values(control)[0];
    const old = value.FilterControlId;
    value.FilterControlId = `${old}-registro`;
    replacements.set(old, value.FilterControlId);
  }
  adjustRegisterLayout(register, tableId, replacements);

  detail.Visuals = detail.Visuals.filter(visual => visualId(visual) !== tableId);
  detail.Name = detail.Name.replace('Dettaglio', 'Approfondimenti');
  for (const text of detail.TextBoxes || []) text.Content = text.Content.replaceAll('Dettaglio', 'Approfondimenti');
  for (const layout of detail.Layouts || []) {
    const elements = layout.Configuration?.GridLayout?.Elements || layout.Configuration?.FreeFormLayout?.Elements;
    if (elements) elements.splice(0, elements.length, ...elements.filter(element => element.ElementId !== tableId));
  }
  return { register, tableId };
}

function scopedFilters(groups, summaryId, detailId, registerId, tableId) {
  const allowed = new Set([summaryId, detailId]);
  return groups.flatMap(group => {
    const kept = [];
    for (const scope of scopeList(group)) {
      if (!allowed.has(scope.SheetId)) continue;
      if (scope.SheetId !== detailId) { kept.push(clone(scope)); continue; }
      if (scope.Scope === 'ALL_VISUALS') {
        kept.push(clone(scope), { ...clone(scope), SheetId: registerId });
      } else {
        assert.equal(scope.Scope, 'SELECTED_VISUALS', `Scope inatteso: ${scope.Scope}`);
        const detailIds = (scope.VisualIds || []).filter(id => id !== tableId);
        if (detailIds.length) kept.push({ ...clone(scope), VisualIds: detailIds });
        if ((scope.VisualIds || []).includes(tableId)) kept.push({ ...clone(scope), SheetId: registerId, VisualIds: [tableId] });
      }
    }
    if (!kept.length) return [];
    const copy = clone(group);
    copy.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations = kept;
    return [copy];
  });
}

function normalizeMultiSheetFilters(definition) {
  const additions = [];
  for (const group of definition.FilterGroups) {
    const scopes = scopeList(group);
    if (scopes.length < 2 || scopes.every(scope => scope.Scope === 'ALL_VISUALS')) continue;
    const allCovered = scopes.every(scope => {
      const sheet = definition.Sheets.find(item => item.SheetId === scope.SheetId);
      const ids = new Set(sheet.Visuals.map(visualId));
      return scope.Scope === 'ALL_VISUALS' ||
        (scope.Scope === 'SELECTED_VISUALS' && scope.VisualIds.length === ids.size &&
          scope.VisualIds.every(id => ids.has(id)));
    });
    if (allCovered) {
      for (const scope of scopes) { scope.Scope = 'ALL_VISUALS'; delete scope.VisualIds; }
      continue;
    }
    const [first, ...others] = scopes;
    group.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations = [first];
    for (const [index, scope] of others.entries()) {
      const copy = clone(group);
      copy.FilterGroupId = `${group.FilterGroupId}-split-${index + 1}`;
      copy.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations = [scope];
      const renamed = new Map();
      for (const filter of copy.Filters) {
        const value = Object.values(filter)[0];
        const old = value.FilterId;
        value.FilterId = `${old}-split-${index + 1}`;
        renamed.set(old, value.FilterId);
      }
      const target = definition.Sheets.find(sheet => sheet.SheetId === scope.SheetId);
      for (const control of target.FilterControls || []) {
        const value = Object.values(control)[0];
        if (renamed.has(value.SourceFilterId)) value.SourceFilterId = renamed.get(value.SourceFilterId);
      }
      additions.push(copy);
    }
  }
  definition.FilterGroups.push(...additions);
}

function buildDefinition(source, section) {
  const definition = clone(source);
  const summary = definition.Sheets.find(sheet => sheet.SheetId === section.sheet);
  const detail = definition.Sheets.find(sheet => sheet.SheetId === `${section.sheet}-detail`);
  assert(summary && detail, `${section.name}: fogli sorgente mancanti`);
  const { register, tableId } = splitDetail(detail);
  definition.Sheets = [summary, detail, register];
  definition.FilterGroups = scopedFilters(source.FilterGroups || [], summary.SheetId, detail.SheetId, register.SheetId, tableId);
  normalizeMultiSheetFilters(definition);

  const ids = definition.Sheets.flatMap(sheet => sheet.Visuals.map(visualId));
  assert.equal(ids.length, new Set(ids).size, `${section.name}: visual duplicati`);
  const sheetIds = new Set(definition.Sheets.map(sheet => sheet.SheetId));
  for (const group of definition.FilterGroups) {
    for (const scope of scopeList(group)) {
      assert(sheetIds.has(scope.SheetId), `${section.name}: filtro su altro foglio`);
      if (scope.Scope === 'SELECTED_VISUALS') {
        const visualIds = new Set(definition.Sheets.find(sheet => sheet.SheetId === scope.SheetId).Visuals.map(visualId));
        for (const id of scope.VisualIds || []) assert(visualIds.has(id), `${section.name}: filtro ${group.FilterGroupId} su ${id} assente`);
      }
    }
  }
  for (const sheet of definition.Sheets) {
    const elementIds = new Set([
      ...sheet.Visuals.map(visualId),
      ...(sheet.TextBoxes || []).map(text => text.SheetTextBoxId)
    ]);
    for (const layout of sheet.Layouts || []) {
      for (const element of layout.Configuration?.GridLayout?.Elements || layout.Configuration?.FreeFormLayout?.Elements || []) {
        assert(elementIds.has(element.ElementId), `${section.name}: elemento ${element.ElementId} senza contenuto`);
      }
    }
  }
  return definition;
}

async function waitFor(kind, id, desiredVersion) {
  const operation = kind === 'analysis' ? 'describe-analysis' : 'describe-dashboard';
  const idFlag = kind === 'analysis' ? '--analysis-id' : '--dashboard-id';
  for (let attempt = 0; attempt < 30; attempt++) {
    const args = ['--aws-account-id', account, idFlag, id];
    if (desiredVersion) args.push('--version-number', String(desiredVersion));
    const result = await aws(operation, args);
    const resource = kind === 'analysis' ? result.Analysis : result.Dashboard.Version;
    if (/SUCCESSFUL$/.test(resource.Status)) return result;
    if (/FAILED$/.test(resource.Status)) throw new Error(`${kind} ${id}: ${resource.Status}: ${JSON.stringify(resource.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`${kind} ${id}: attesa scaduta`);
}

if (!account || !originalAnalysisId || !originalDashboardId || !config.userArn) throw new Error('Configurazione QuickSight incompleta.');
const [analysis, dashboard, dashboardMeta] = await Promise.all([
  aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', originalAnalysisId]),
  aws('describe-dashboard-definition', ['--aws-account-id', account, '--dashboard-id', originalDashboardId]),
  aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', originalDashboardId])
]);
assert.equal(analysis.Definition.Sheets.length, 12, 'Analisi sorgente: attesi 12 fogli');
assert.equal(dashboard.Definition.Sheets.length, 12, 'Dashboard sorgente: attesi 12 fogli');
const sourceVersion = dashboardMeta.Dashboard.Version.VersionNumber;
const dashboardIds = new Set(dashboard.Definition.Sheets.map(sheet => sheet.SheetId.replace(`${originalDashboardId}_`, '')));
for (const sheet of analysis.Definition.Sheets) assert(dashboardIds.has(sheet.SheetId), `Foglio ${sheet.SheetId} non pubblicato`);
const source = analysis.Definition;
save('six-pairs-source.snapshot.json', { capturedAt: new Date().toISOString(), sourceAnalysisId: originalAnalysisId,
  sourceDashboardId: originalDashboardId, sourceDashboardVersion: sourceVersion,
  analysisDefinition: source, dashboardDefinition: dashboard.Definition });

for (const section of sections) {
  const definition = buildDefinition(source, section);
  const analysisName = `AZ | BI | ${section.name}`;
  const dashboardName = `AZ | BI | ${section.name}`;
  const analysisRequest = save(`six-${section.view}-analysis.request.json`, {
    AwsAccountId: account, AnalysisId: section.asset, Name: analysisName, Definition: definition,
    ThemeArn: analysis.ThemeArn, Permissions: [{ Principal: config.userArn, Actions: analysisOwnerActions }]
  });
  const dashboardRequest = save(`six-${section.view}-dashboard.request.json`, {
    AwsAccountId: account, DashboardId: section.asset, Name: dashboardName, Definition: definition,
    ThemeArn: dashboardMeta.Dashboard.Version.ThemeArn || analysis.ThemeArn,
    Permissions: [{ Principal: config.userArn, Actions: dashboardOwnerActions }],
    VersionDescription: `Prima pubblicazione da ${section.asset}`
  });
  console.log(`${section.name}: 3 fogli, ${definition.Sheets.reduce((n, sheet) => n + sheet.Visuals.length, 0)} visual, ${definition.FilterGroups.length} gruppi filtro.`);
  if (!publish) continue;

  let newAnalysis = null;
  try { newAnalysis = await aws('describe-analysis', ['--aws-account-id', account, '--analysis-id', section.asset]); }
  catch (error) { if (!/ResourceNotFoundException/.test(error.message)) throw error; }
  if (!newAnalysis) {
    await aws('create-analysis', ['--cli-input-json', analysisRequest]);
    await waitFor('analysis', section.asset);
    console.log(`  Analisi creata: ${section.asset}`);
  } else console.log(`  Analisi già presente: ${section.asset}`);

  let newDashboard = null;
  try { newDashboard = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', section.asset]); }
  catch (error) { if (!/ResourceNotFoundException/.test(error.message)) throw error; }
  if (!newDashboard) {
    const created = await aws('create-dashboard', ['--cli-input-json', dashboardRequest]);
    const version = Number(created.VersionArn?.split('/').pop());
    assert(Number.isInteger(version), `${section.name}: versione non restituita`);
    await waitFor('dashboard', section.asset, version);
    console.log(`  Dashboard creata: ${section.asset} v${version}`);
  } else console.log(`  Dashboard già presente: ${section.asset}`);

  const [verifiedAnalysis, verifiedDashboard] = await Promise.all([
    aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', section.asset]),
    aws('describe-dashboard-definition', ['--aws-account-id', account, '--dashboard-id', section.asset])
  ]);
  assert.equal(verifiedAnalysis.Definition.Sheets.length, 3, `${section.name}: analisi incompleta`);
  assert.equal(verifiedDashboard.Definition.Sheets.length, 3, `${section.name}: dashboard incompleta`);
  assert.deepEqual(verifiedAnalysis.Definition.Sheets.map(sheet => sheet.SheetId), definition.Sheets.map(sheet => sheet.SheetId));
  const actualDashboardSheets = verifiedDashboard.Definition.Sheets.map(sheet => sheet.SheetId);
  const expectedSheets = definition.Sheets.map(sheet => sheet.SheetId);
  assert(actualDashboardSheets.every((id, index) => id === expectedSheets[index] || id === `${section.asset}_${expectedSheets[index]}`),
    `${section.name}: ID dei fogli pubblicati inattesi`);
  console.log('  Struttura verificata.');
}
if (!publish) console.log('Anteprima riuscita; usa --publish per creare gli asset.');
