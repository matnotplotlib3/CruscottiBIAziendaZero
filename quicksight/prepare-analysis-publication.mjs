import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const read = filename => JSON.parse(fs.readFileSync(path.join(here, filename), 'utf8').replace(/^\uFEFF/, ''));
const write = (filename, payload) => {
  const json = JSON.stringify(payload, null, 2).replace(/[^\x00-\x7F]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(path.join(here, filename), `${json}\n`);
};

const repairs = new Map([
  ['\u00E2\u2020\u2019', '\u2192'], // freccia: â†’
  ['\u00E2\u20AC\u2122', "'"],     // apostrofo: â€™
  ['\u00C2\u00B7', '\u00B7'],       // punto mediano
  ['\u00C2\u00B0', '\u00B0'],       // simbolo dei gradi
  ['\u00C3\u00A0', '\u00E0'],       // à
  ['\u00C3\u00A8', '\u00E8'],       // è
  ['\u00C3\u00A9', '\u00E9'],       // é
  ['\u00C3\u00B9', '\u00F9']        // ù
]);
const counts = new Map();
function repair(value) {
  if (typeof value === 'string') {
    for (const [bad, good] of repairs) {
      const count = value.split(bad).length - 1;
      if (count) {
        value = value.replaceAll(bad, good);
        counts.set(bad, (counts.get(bad) || 0) + count);
      }
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(repair);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, repair(item)]));
  }
  return value;
}

const analysis = read(process.argv[2] || 'user-edit-analysis.snapshot.json');
const dashboard = read(process.argv[3] || 'user-edit-dashboard.snapshot.json');
if (analysis.Status !== 200 || dashboard.Status !== 200) throw new Error('Snapshot QuickSight non valido');
const definition = repair(analysis.Definition);
if (definition.Sheets.length !== 6) throw new Error('Sono attesi sei cruscotti');
const remaining = JSON.stringify(definition).match(/(?:Ã|Â|â|�)./g);
if (remaining) throw new Error(`Testo ancora alterato: ${[...new Set(remaining)].join(', ')}`);

write('update-user-analysis.request.json', {
  AwsAccountId: config.accountId,
  AnalysisId: config.compactAnalysisId,
  Name: analysis.Name,
  Definition: definition,
  ThemeArn: analysis.ThemeArn
});
write('publish-user-analysis.request.json', {
  AwsAccountId: config.accountId,
  DashboardId: config.compactDashboardId,
  Name: dashboard.Name,
  Definition: definition,
  ThemeArn: dashboard.ThemeArn
});
console.log(`Preparati ${definition.Sheets.length} fogli dall'analisi: ${[...counts.values()].reduce((a, b) => a + b, 0)} testi corretti.`);
