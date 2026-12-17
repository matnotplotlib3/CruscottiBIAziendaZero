// Aggiunge ai dataset territoriali i campi gia presenti nelle due viste sorgente.
// Anteprima: node quicksight/extend-territorial-datasets.mjs
// Aggiornamento: node quicksight/extend-territorial-datasets.mjs --publish
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const schemas = JSON.parse(fs.readFileSync(path.join(here, 'compact-schemas.snapshot.json'), 'utf8'));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const run = promisify(execFile);
const publish = process.argv.includes('--publish');
const plans = [
  { id: 'az-bi-titoli-provincia', source: 'vw_bi_strutture_titoli_scadenze.csv', fields: [
    'scadenza', 'titolo_tipo_descrizione', 'flag_scaduto', 'flag_in_scadenza_60gg', 'giorni_residui'
  ] },
  { id: 'az-bi-udo-provincia', source: 'vw_bi_strutture_sedi_udo.csv', fields: [
    'ambito_descrizione', 'stato_udo_descrizione', 'attivo'
  ] }
];

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args,
      '--region', config.region || 'eu-central-1', '--profile', config.awsProfile, '--output', 'json'], {
      windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' }
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}

function save(name, value) {
  const file = path.join(here, name);
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7f]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}

for (const plan of plans) {
  const live = await aws('describe-data-set', ['--aws-account-id', config.accountId, '--data-set-id', plan.id]);
  assert.equal(live.DataSet.ImportMode, 'SPICE', `${plan.id}: import mode inatteso`);
  const source = schemas.datasets.find(item => item.name === plan.source);
  assert(source, `${plan.source}: schema locale assente`);
  const sourceId = source.arn.split('/').pop();
  const sourceLive = await aws('describe-data-set', ['--aws-account-id', config.accountId,
    '--data-set-id', sourceId]);
  const dataset = live.DataSet;
  const metric = dataset.DataPrepConfiguration.SourceTableMap['source-metric'].DataSet;
  const projected = dataset.DataPrepConfiguration.TransformStepMap['select-fields'].ProjectStep.ProjectedColumns;
  assert.equal(metric.DataSetArn, source.arn, `${plan.id}: dataset sorgente cambiato`);
  const missing = plan.fields.filter(name => !dataset.OutputColumns.some(column => column.Name === name));
  console.log(`${plan.id}: ${missing.length ? `campi da aggiungere: ${missing.join(', ')}` : 'gia aggiornato'}`);
  if (!missing.length) continue;
  const before = save(`${plan.id}-enrichment-before.snapshot.json`, live);
  const updated = structuredClone(dataset);
  const input = updated.DataPrepConfiguration.SourceTableMap['source-metric'].DataSet.InputColumns;
  const output = updated.DataPrepConfiguration.TransformStepMap['select-fields'].ProjectStep.ProjectedColumns;
  for (const name of missing) {
    const column = source.columns.find(item => item.name === name);
    assert(column, `${plan.source}: ${name} non trovato`);
    const sourceColumn = sourceLive.DataSet.OutputColumns.find(item => item.Name === name);
    assert(sourceColumn?.Id, `${plan.source}: identificativo sorgente di ${name} assente`);
    if (!input.some(item => item.Name === name)) input.push({ Name: name, Id: sourceColumn.Id, Type: column.type });
    if (!output.includes(name)) output.push(name);
  }
  assert(output.length === new Set(output).size, `${plan.id}: colonne duplicate`);
  assert(projected.every(name => output.includes(name)), `${plan.id}: rimosse colonne esistenti`);
  const request = save(`${plan.id}-enrichment.request.json`, {
    AwsAccountId: config.accountId, DataSetId: plan.id, Name: dataset.Name,
    ImportMode: dataset.ImportMode, PhysicalTableMap: dataset.PhysicalTableMap,
    DataPrepConfiguration: updated.DataPrepConfiguration,
    SemanticModelConfiguration: dataset.SemanticModelConfiguration
  });
  if (!publish) { console.log(`  Anteprima salvata; backup: ${path.basename(before)}`); continue; }
  await aws('update-data-set', ['--cli-input-json', request]);
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    const latest = (await aws('describe-data-set', ['--aws-account-id', config.accountId, '--data-set-id', plan.id])).DataSet;
    if (missing.every(name => latest.OutputColumns.some(column => column.Name === name))) break;
    if (attempt === 29) throw new Error(`${plan.id}: nuove colonne non pubblicate`);
  }
  const ingestions = await aws('list-ingestions', ['--aws-account-id', config.accountId, '--data-set-id', plan.id]);
  const latestIngestion = ingestions.Ingestions?.[0];
  if (latestIngestion) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const current = await aws('describe-ingestion', ['--aws-account-id', config.accountId,
        '--data-set-id', plan.id, '--ingestion-id', latestIngestion.IngestionId]);
      const status = current.Ingestion.IngestionStatus;
      if (status === 'COMPLETED') { console.log(`  Ingestione completata: ${current.Ingestion.RowInfo?.RowsIngested ?? '?'} righe`); break; }
      if (status === 'FAILED' || status === 'CANCELLED') throw new Error(`${plan.id}: ingestione ${status}`);
      if (attempt === 39) throw new Error(`${plan.id}: attesa ingestione scaduta`);
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
  }
}
if (!publish) console.log('Anteprima riuscita; usa --publish per aggiornare i due dataset.');
