import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(fs.readFileSync(path.join(here, name), 'utf8').replace(/^\uFEFF/, ''));
const write = (name, value) => fs.writeFileSync(path.join(here, name),
  JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');
const config = read('../config.local.json');
const before = read(process.argv[2] || 'feedback-analysis.snapshot.json').Definition;
const dashboard = read(process.argv[3] || 'feedback-dashboard.snapshot.json');
const updated = read(process.argv[4] || 'feedback-analysis-updated.snapshot.json').Definition;
const prefix = `${config.compactDashboardId}_`;
const idMap = new Map();
const hierarchyMap = new Map();
function collect(left, right, key = '') {
  if (typeof left === 'string' && typeof right === 'string' && left !== right) {
    if (right === `${prefix}${left}` || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/.test(right)) {
      const target = key === 'HierarchyId' ? hierarchyMap : idMap;
      const previous = target.get(left);
      if (previous && previous !== right) throw new Error(`ID ambiguo: ${left}`);
      target.set(left, right);
    }
  } else if (Array.isArray(left) && Array.isArray(right)) {
    for (let i = 0; i < Math.min(left.length, right.length); i++) collect(left[i], right[i], key);
  } else if (left && right && typeof left === 'object' && typeof right === 'object') {
    for (const childKey of Object.keys(left)) if (childKey in right) collect(left[childKey], right[childKey], childKey);
  }
}
collect(before, dashboard.Definition);
// Alcune versioni precedenti hanno prefissato il campo della serie mensile;
// le dashboard correnti lo conservano senza prefisso. Seguiamo la versione letta.
if (JSON.stringify(dashboard.Definition).includes(`"${prefix}st-title-types-atto-data-mese"`)) {
  idMap.set('st-title-types-atto-data-mese', `${prefix}st-title-types-atto-data-mese`);
  hierarchyMap.set('st-title-types-atto-data-mese', `${prefix}st-title-types-atto-data-mese`);
}
const previousTextBoxes = new Set(before.Sheets.flatMap(s => (s.TextBoxes || []).map(x => x.SheetTextBoxId)));
for (const sheet of updated.Sheets) for (const box of sheet.TextBoxes || []) {
  if (!previousTextBoxes.has(box.SheetTextBoxId))
    idMap.set(box.SheetTextBoxId, `${prefix}${box.SheetTextBoxId}`);
}
const previousVisuals = new Set(before.Sheets.flatMap(s => s.Visuals.map(x => Object.values(x)[0].VisualId)));
for (const sheet of updated.Sheets) for (const item of sheet.Visuals) {
  const visualId = Object.values(item)[0].VisualId;
  if (!previousVisuals.has(visualId)) idMap.set(visualId, `${prefix}${visualId}`);
}
function rebase(node, key = '') {
  if (typeof node === 'string') return (key === 'HierarchyId' ? hierarchyMap : idMap).get(node) || node;
  if (Array.isArray(node)) return node.map(item => rebase(item, key));
  if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, rebase(v, k)]));
  return node;
}
// L'analisi precedente, ribasata, deve coincidere con la dashboard corrente.
function firstDifference(a, b, where = 'Definition') {
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return a === b ? null : `${where}: ${JSON.stringify(a)} / ${JSON.stringify(b)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (!(key in a) || !(key in b)) return `${where}.${key}: campo mancante`;
    const diff = firstDifference(a[key], b[key], `${where}.${key}`);
    if (diff) return diff;
  }
  return null;
}
const baselineDifference = firstDifference(rebase(before), dashboard.Definition);
if (baselineDifference) throw new Error(`Analisi e dashboard originarie divergono: ${baselineDifference}`);
const definition = rebase(updated);
for (let i = 0; i < definition.Sheets.length; i++) {
  if (definition.Sheets[i].SheetId !== dashboard.Definition.Sheets[i].SheetId)
    throw new Error(`ID foglio ${i} non preservato`);
}
write(process.argv[5] || 'feedback-dashboard-update.request.json', {
  AwsAccountId: config.accountId, DashboardId: config.compactDashboardId,
  Name: dashboard.Name, Definition: definition, ThemeArn: dashboard.ThemeArn,
  VersionDescription: 'Feedback cruscotti: terminologia, formati italiani e grafici'
});
console.log(`Pronta dashboard: ${definition.Sheets.length} fogli; ${idMap.size} ID conservati.`);
