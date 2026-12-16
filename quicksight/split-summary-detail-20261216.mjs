// Divide i sei fogli QuickSight in Sintesi e Dettaglio, senza duplicare i visual.
// Analisi e dashboard rimangono collegate; nessuna modifica senza --publish.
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

const sections = [
  { id: 'az-control-tower', title: 'Control Tower', detail: ['ct-trend', 'ct-detail'], rows: { 'ct-trend': 2, 'ct-detail': 13 } },
  { id: 'az-strutture', title: 'Strutture e titoli', detail: ['st-title-types', 'st-ulss-province', 'st-ulss', 'st-detail'] },
  { id: 'az-mezzi', title: 'Trasporto e Soccorso', detail: ['mz-territory', 'mz-brand', 'mz-detail'], rows: { 'mz-territory': 2, 'mz-brand': 2, 'mz-detail': 18 } },
  { id: 'az-autorizzazione', title: 'Autorizzazione', detail: ['au-trend', 'au-detail'], rows: { 'au-trend': 2, 'au-detail': 13 } },
  { id: 'az-accreditamento', title: 'Accreditamento', detail: ['ac-trend', 'ac-detail'], rows: { 'ac-trend': 2, 'ac-detail': 13 } },
  { id: 'az-visite', title: 'Visite e valutatori', detail: ['vi-gravity', 'vi-duration', 'vi-detail'], rows: { 'vi-gravity': 2, 'vi-duration': 2, 'vi-detail': 18 } }
];

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args,
      '--region', config.region, '--profile', config.awsProfile, '--output', 'json'], {
      windowsHide: true, maxBuffer: 24 * 1024 * 1024,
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

function visualId(item) { return Object.values(item)[0].VisualId; }
function elementIdsFor(sheet) { return sheet.Layouts[0].Configuration.GridLayout?.Elements || sheet.Layouts[0].Configuration.FreeFormLayout?.Elements; }
function sheet(definition, id) {
  const result = definition.Sheets.find(item => item.SheetId === id);
  assert(result, `Foglio ${id} mancante`);
  return result;
}

function copyControls(source, destination) {
  const renamed = new Map();
  destination.ParameterControls = structuredClone(source.ParameterControls || []).map(control => {
    const value = Object.values(control)[0];
    const old = value.ParameterControlId;
    value.ParameterControlId = `${old}-detail`;
    renamed.set(old, value.ParameterControlId);
    return control;
  });
  destination.FilterControls = structuredClone(source.FilterControls || []).map(control => {
    const value = Object.values(control)[0];
    const old = value.FilterControlId;
    value.FilterControlId = `${old}-detail`;
    renamed.set(old, value.FilterControlId);
    return control;
  });
  destination.SheetControlLayouts = structuredClone(source.SheetControlLayouts || []);
  for (const layout of destination.SheetControlLayouts) {
    for (const element of layout.Configuration?.GridLayout?.Elements || []) {
      assert(renamed.has(element.ElementId), `Controllo ${element.ElementId} non trovato`);
      element.ElementId = renamed.get(element.ElementId);
    }
  }
}

function splitFilterScopes(definition, originalId, detailId, detailVisualIds) {
  for (const group of definition.FilterGroups || []) {
    const scopes = group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations;
    if (!scopes) continue;
    const additions = [];
    for (const scope of scopes.filter(item => item.SheetId === originalId)) {
      if (scope.Scope === 'ALL_VISUALS') {
        additions.push({ SheetId: detailId, Scope: 'ALL_VISUALS' });
        continue;
      }
      assert(scope.Scope === 'SELECTED_VISUALS' && Array.isArray(scope.VisualIds),
        `Ambito filtro ${group.FilterGroupId} inatteso`);
      const moved = scope.VisualIds.filter(id => detailVisualIds.has(id));
      if (moved.length) additions.push({ SheetId: detailId, Scope: 'SELECTED_VISUALS', VisualIds: moved });
      scope.VisualIds = scope.VisualIds.filter(id => !detailVisualIds.has(id));
    }
    group.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations = [
      ...scopes.filter(item => item.Scope !== 'SELECTED_VISUALS' || item.VisualIds.length),
      ...additions
    ];
  }
}

function normalizeMultiSheetFilters(definition) {
  const additions = [];
  for (const group of definition.FilterGroups || []) {
    const scopes = group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || [];
    if (scopes.length < 2 || scopes.every(scope => scope.Scope === 'ALL_VISUALS')) continue;
    const allCovered = scopes.every(scope => {
      const ids = new Set(sheet(definition, scope.SheetId).Visuals.map(visualId));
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
    for (const scope of others) {
      const clone = structuredClone(group);
      clone.FilterGroupId = `${group.FilterGroupId}-${scope.SheetId.split('_').pop()}-detail`;
      clone.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations = [scope];
      const renamed = new Map();
      for (const filter of clone.Filters) {
        const value = Object.values(filter)[0];
        const old = value.FilterId;
        value.FilterId = `${old}-detail`;
        renamed.set(old, value.FilterId);
      }
      const target = sheet(definition, scope.SheetId);
      for (const control of target.FilterControls || []) {
        const value = Object.values(control)[0];
        if (renamed.has(value.SourceFilterId)) value.SourceFilterId = renamed.get(value.SourceFilterId);
      }
      additions.push(clone);
    }
  }
  definition.FilterGroups.push(...additions);
}

function configureCrossSheetControls(definition) {
  for (const group of definition.FilterGroups || []) {
    const scopes = group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || [];
    if (scopes.length < 2) continue;
    assert(scopes.every(scope => scope.Scope === 'ALL_VISUALS'), `${group.FilterGroupId}: ambito multiplo non valido`);
    for (const filter of group.Filters) {
      const value = Object.values(filter)[0];
      const controls = scopes.flatMap(scope => (sheet(definition, scope.SheetId).FilterControls || [])
        .filter(control => Object.values(control)[0].SourceFilterId === value.FilterId));
      if (!controls.length) continue;
      const kind = Object.keys(controls[0])[0];
      assert(['Dropdown', 'TextField'].includes(kind), `Controllo ${kind} non supportato`);
      assert(controls.every(control => Object.keys(control)[0] === kind), 'Tipi controllo diversi tra fogli');
      const source = controls[0][kind];
      const options = kind === 'Dropdown'
        ? { DefaultDropdownOptions: { Type: source.Type, DisplayOptions: source.DisplayOptions } }
        : { DefaultTextFieldOptions: { DisplayOptions: source.DisplayOptions } };
      value.DefaultFilterControlConfiguration = { Title: source.Title, ControlOptions: options };
      for (const control of controls) {
        const old = Object.values(control)[0];
        delete control[kind];
        control.CrossSheet = { FilterControlId: old.FilterControlId, SourceFilterId: old.SourceFilterId };
      }
    }
  }
}

function detailHeader(section, original, detail) {
  const source = original.TextBoxes.find(item => item.SheetTextBoxId === `${section.id}-header`);
  assert(source, `Titolo ${section.id} mancante`);
  const id = `${section.id}-detail-header`;
  detail.TextBoxes = [{ SheetTextBoxId: id,
    Content: `<text-box><inline color="#123c4b" font-size="22px"><b>${section.title} · Dettaglio</b></inline><br/><inline color="#39577a" font-size="12px">Approfondimenti e registro dati · filtri condivisi con Sintesi</inline></text-box>`
  }];
  const sourceElement = elementIdsFor(original).find(item => item.ElementId === source.SheetTextBoxId);
  assert(sourceElement, 'Elemento del titolo mancante');
  const element = structuredClone(sourceElement);
  element.ElementId = id;
  return element;
}

function splitSheet(definition, section, prefix = '') {
  const originalId = `${prefix}${section.id}`;
  const detailId = `${originalId}-detail`;
  if (definition.Sheets.some(item => item.SheetId === detailId)) return;
  const original = sheet(definition, originalId);
  const detail = structuredClone(original);
  const moved = new Set(section.detail.map(id => `${prefix}${id}`));
  const allVisuals = new Set(original.Visuals.map(visualId));
  for (const id of moved) assert(allVisuals.has(id), `${id}: visual mancante`);
  detail.SheetId = detailId;
  detail.Name = `${original.Name} · Dettaglio`;
  original.Name = `${original.Name} · Sintesi`;
  detail.Visuals = detail.Visuals.filter(item => moved.has(visualId(item)));
  original.Visuals = original.Visuals.filter(item => !moved.has(visualId(item)));
  copyControls(original, detail);
  const header = detailHeader(section, original, detail);
  const originalElements = elementIdsFor(original);
  const detailElements = elementIdsFor(detail);
  assert(originalElements && detailElements, 'Layout foglio mancante');
  const kept = originalElements.filter(item => !moved.has(item.ElementId));
  const relocated = detailElements.filter(item => moved.has(item.ElementId));
  assert(relocated.length === moved.size, `${section.id}: elementi visual mancanti`);
  if (original.Layouts[0].Configuration.GridLayout) {
    original.Layouts[0].Configuration.GridLayout.Elements = kept;
    detail.Layouts[0].Configuration.GridLayout.Elements = [header, ...relocated];
    for (const element of relocated) {
      const base = element.ElementId.slice(prefix.length);
      assert(Number.isInteger(section.rows?.[base]), `Riga ${base} mancante`);
      element.RowIndex = section.rows[base];
    }
  } else {
    assert(section.id === 'az-strutture', 'Foglio free-form inatteso');
    original.Layouts[0].Configuration.FreeFormLayout.Elements = kept;
    detail.Layouts[0].Configuration.FreeFormLayout.Elements = [header, ...relocated];
    for (const element of relocated) {
      const base = element.ElementId.slice(prefix.length);
      const table = base === 'st-detail';
      element.YAxisLocation = table ? '562px' : '130px';
      element.Height = table ? '430px' : '420px';
    }
  }
  splitFilterScopes(definition, originalId, detailId, moved);
  definition.Sheets.push(detail);
}

function validate(definition, prefix = '') {
  assert.equal(definition.Sheets.length, 12, 'Sono attesi dodici fogli');
  const sheetIds = definition.Sheets.map(item => item.SheetId);
  assert.equal(new Set(sheetIds).size, sheetIds.length, 'ID foglio duplicati');
  const allVisuals = definition.Sheets.flatMap(item => item.Visuals.map(visualId));
  assert.equal(new Set(allVisuals).size, allVisuals.length, 'ID visual duplicati');
  for (const section of sections) {
    const summary = sheet(definition, `${prefix}${section.id}`);
    const detail = sheet(definition, `${prefix}${section.id}-detail`);
    const details = new Set(section.detail.map(id => `${prefix}${id}`));
    assert(detail.Visuals.every(item => details.has(visualId(item))));
    assert(summary.Visuals.every(item => !details.has(visualId(item))));
    assert(detail.Visuals.some(item => /detail$/.test(visualId(item))), 'Tabella non presente nel dettaglio');
    for (const part of [summary, detail]) {
      const ids = new Set(part.Visuals.map(visualId));
      const texts = new Set(part.TextBoxes.map(item => item.SheetTextBoxId));
      for (const element of elementIdsFor(part)) {
        if (element.ElementType === 'VISUAL') assert(ids.has(element.ElementId), `Elemento ${element.ElementId} senza visual`);
        if (element.ElementType === 'TEXT_BOX') assert(texts.has(element.ElementId), `Testo ${element.ElementId} mancante`);
      }
      const controls = new Set([
        ...(part.ParameterControls || []).map(item => Object.values(item)[0].ParameterControlId),
        ...(part.FilterControls || []).map(item => Object.values(item)[0].FilterControlId)
      ]);
      for (const layout of part.SheetControlLayouts || []) {
        for (const element of layout.Configuration?.GridLayout?.Elements || []) {
          assert(controls.has(element.ElementId), `Controllo ${element.ElementId} mancante`);
        }
      }
    }
  }
  for (const group of definition.FilterGroups || []) {
    for (const scope of group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || []) {
      const target = sheet(definition, scope.SheetId);
      if (scope.Scope === 'SELECTED_VISUALS') {
        const ids = new Set(target.Visuals.map(visualId));
        for (const id of scope.VisualIds) assert(ids.has(id), `${group.FilterGroupId}: ${id} sul foglio errato`);
      }
    }
  }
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
if (analysis.Definition.Sheets.length === 12 && dashboard.Definition.Sheets.length === 12) {
  validate(analysis.Definition);
  validate(dashboard.Definition, `${dashboardId}_`);
  console.log(`Analisi e dashboard v${version} hanno gia dodici fogli.`);
  process.exit(0);
}
assert.equal(analysis.Definition.Sheets.length, 6, 'Analisi inattesa');
assert.equal(dashboard.Definition.Sheets.length, 6, 'Dashboard inattesa');
const patchedAnalysis = structuredClone(analysis.Definition);
const patchedDashboard = structuredClone(dashboard.Definition);
for (const section of sections) {
  splitSheet(patchedAnalysis, section);
  splitSheet(patchedDashboard, section, `${dashboardId}_`);
}
normalizeMultiSheetFilters(patchedAnalysis);
normalizeMultiSheetFilters(patchedDashboard);
configureCrossSheetControls(patchedAnalysis);
configureCrossSheetControls(patchedDashboard);
for (const [definition, prefix] of [[patchedAnalysis, ''], [patchedDashboard, `${dashboardId}_`]]) {
  definition.Sheets = sections.flatMap(section => [
    sheet(definition, `${prefix}${section.id}`),
    sheet(definition, `${prefix}${section.id}-detail`)
  ]);
}
validate(patchedAnalysis);
validate(patchedDashboard, `${dashboardId}_`);
const analysisRequest = save('summary-detail-analysis.request.json', { AwsAccountId: account,
  AnalysisId: analysisId, Name: analysis.Name, Definition: patchedAnalysis, ThemeArn: analysis.ThemeArn });
const dashboardRequest = save('summary-detail-dashboard.request.json', { AwsAccountId: account,
  DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name, Definition: patchedDashboard,
  ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  DashboardPublishOptions: { SheetControlsOption: { VisibilityState: 'EXPANDED' } },
  VersionDescription: 'Sei cruscotti con fogli Sintesi e Dettaglio' });
console.log(`Pronti 12 fogli QuickSight dalla dashboard v${version}.`);
if (!publish) { console.log('Anteprima riuscita; usa --publish per aggiornare QuickSight.'); process.exit(0); }
save('summary-detail-before.snapshot.json', { capturedAt: new Date().toISOString(), version, analysis, dashboard });
await aws('update-analysis', ['--cli-input-json', analysisRequest]);
await waitForAnalysis();
const updatedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
validate(updatedAnalysis.Definition);
const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, version, 'Dashboard modificata durante la pubblicazione');
const result = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const nextVersion = Number(result.VersionArn?.split('/').pop());
assert(Number.isInteger(nextVersion), 'Versione candidata mancante');
await waitForDashboard(nextVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
validate(candidate.Definition, `${dashboardId}_`);
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(nextVersion)]);
console.log(`Dashboard QuickSight v${nextVersion} pubblicata.`);
