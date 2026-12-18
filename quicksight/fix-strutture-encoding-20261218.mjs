// Ripristina i testi alterati dalla lettura UTF-8 come Windows-1252 in una richiesta CLI.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const run = promisify(execFile);
const id = config.analyses?.strutture;
const extension = [...'€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'];
const reverse = new Map(extension.map((character, index) => [character, index + 128]));
const changes = [];

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(config.awsCliPath || 'aws', [
      'quicksight', operation, ...args, '--region', config.region || 'eu-central-1',
      '--profile', config.awsProfile, '--output', 'json'
    ], { windowsHide: true, maxBuffer: 24 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' } });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}
function recover(value, location = '') {
  if (Array.isArray(value)) return value.map((item, index) => recover(item, `${location}[${index}]`));
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, recover(item, `${location}.${key}`)]));
  if (typeof value !== 'string' || !/[ÃÂâ]/.test(value)) return value;
  const bytes = [...value].map(character => reverse.get(character) ?? character.charCodeAt(0));
  if (bytes.some(byte => byte > 255)) return value;
  const fixed = Buffer.from(bytes).toString('utf8');
  if (fixed.includes('\ufffd') || fixed === value) return value;
  changes.push({ location, before: value.slice(0, 60), after: fixed.slice(0, 60) });
  return fixed;
}

assert(id);
const live = await aws('describe-analysis-definition', [
  '--aws-account-id', config.accountId, '--analysis-id', id]);
const definition = recover(live.Definition);
assert(changes.length > 0, 'Nessun testo da riparare');
const request = path.join(here, 'fix-strutture-encoding.request.json');
const payload = { AwsAccountId: config.accountId, AnalysisId: id,
  Name: recover(live.Name), ThemeArn: live.ThemeArn, Definition: definition };
fs.writeFileSync(request, JSON.stringify(payload, null, 2).replace(/[^\x00-\x7f]/g,
  character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`));
console.log(`Testi da correggere: ${changes.length}`);
console.log(JSON.stringify(changes.slice(0, 8), null, 2));
if (!process.argv.includes('--publish')) process.exit(0);
await aws('update-analysis', ['--cli-input-json', `file://${request}`]);
for (let attempt = 0; attempt < 30; attempt++) {
  const state = (await aws('describe-analysis', [
    '--aws-account-id', config.accountId, '--analysis-id', id])).Analysis;
  if (['UPDATE_SUCCESSFUL', 'CREATION_SUCCESSFUL'].includes(state.Status)) {
    console.log('Testi dell’analisi Strutture e titoli ripristinati.');
    process.exit(0);
  }
  if (['UPDATE_FAILED', 'CREATION_FAILED'].includes(state.Status))
    throw new Error(JSON.stringify(state.Errors || []));
  await new Promise(resolve => setTimeout(resolve, 2000));
}
throw new Error('Aggiornamento analisi non terminato in tempo.');
