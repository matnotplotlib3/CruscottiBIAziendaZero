import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const config = JSON.parse(fs.readFileSync(path.join(root, 'config.local.json'), 'utf8'));
const source = path.resolve(process.env.COMPACT_DATA_DIR || path.join(root, '..', 'outputs', 'bi_real_plus_mock_compact_20261202'));
const expected = JSON.parse(fs.readFileSync(path.join(source, 'RIEPILOGO_COMPATTO.json'), 'utf8')).viste;
const names = Object.keys(expected).sort();
const account = config.accountId;
const region = config.region || 'eu-central-1';
const profile = config.awsProfile;
const aws = config.awsCliPath || 'aws';

async function call(command, args) {
  const commandArgs = ['quicksight', command, ...args, '--aws-account-id', account, '--region', region, '--output', 'json'];
  if (profile) commandArgs.push('--profile', profile);
  const { stdout } = await execFileAsync(aws, commandArgs, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  return JSON.parse(stdout);
}

const all = await call('list-data-sets', ['--query', 'DataSetSummaries[].{Name:Name,DataSetId:DataSetId,Arn:Arn,ImportMode:ImportMode,LastUpdatedTime:LastUpdatedTime}']);
const matches = names.map(name => {
  const rows = all.filter(item => item.Name === name);
  const chosen = config.compactDatasetIds?.[name]
    ? rows.find(item => item.DataSetId === config.compactDatasetIds[name])
    : rows.sort((a, b) => Date.parse(b.LastUpdatedTime) - Date.parse(a.LastUpdatedTime))[0];
  if (!chosen) throw new Error(`Dataset compatto mancante: ${name}`);
  return { name, ...chosen };
});

async function inspect(item) {
  const [detail, ingestions] = await Promise.all([
    call('describe-data-set', ['--data-set-id', item.DataSetId, '--query', 'DataSet.{OutputColumns:OutputColumns,ConsumedSpiceCapacityInBytes:ConsumedSpiceCapacityInBytes}']),
    call('list-ingestions', ['--data-set-id', item.DataSetId, '--max-results', '10', '--query', 'Ingestions[].{Status:IngestionStatus,Time:CreatedTime,Rows:RowInfo,Error:ErrorInfo}'])
  ]);
  const latest = ingestions.sort((a, b) => Date.parse(b.Time) - Date.parse(a.Time))[0];
  const columns = detail.OutputColumns.map(({ Name, Type }) => ({ name: Name, type: Type }));
  const csvColumns = fs.readFileSync(path.join(source, item.name), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0].split(',');
  const missing = csvColumns.filter(name => !columns.some(column => column.name === name));
  const actual = latest?.Rows?.RowsIngested;
  const result = {
    name: item.name, id: item.DataSetId, arn: item.Arn, importMode: item.ImportMode,
    lastUpdated: item.LastUpdatedTime, expectedRows: expected[item.name], ingestedRows: actual,
    ingestionStatus: latest?.Status, ingestionError: latest?.Error,
    consumedSpiceCapacityInBytes: detail.ConsumedSpiceCapacityInBytes,
    missing, columns
  };
  console.log(`${result.name}: ${actual}/${result.expectedRows} righe, ${columns.length}/${csvColumns.length} colonne, ${latest?.Status}${missing.length ? `, mancanti ${missing.join(',')}` : ''}`);
  return result;
}

const datasets = await Promise.all(matches.map(inspect));
fs.writeFileSync(path.join(here, 'compact-schemas.snapshot.json'), JSON.stringify({ account, region, datasets }, null, 2) + '\n');
const bad = datasets.filter(item => item.ingestionStatus !== 'COMPLETED' || item.ingestedRows !== item.expectedRows || item.missing.length);
console.log(`Verificati ${datasets.length} dataset; anomalie: ${bad.length}`);
if (bad.length) process.exitCode = 1;
