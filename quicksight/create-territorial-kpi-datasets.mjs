// Crea due dataset derivati dai CSV già caricati, aggiungendo la provincia
// della sede ai conteggi di UDO e titoli. Le sorgenti originali non cambiano.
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
const create = process.argv.includes('--create');
const refresh = process.argv.includes('--refresh');
assert(!(create && refresh), 'Usa --create oppure --refresh');
const ids = config.compactDatasetIds;
const specs = [
  { id: 'az-bi-udo-provincia', name: 'BI · Unità di offerta per provincia', sourceId: ids['vw_bi_strutture_sedi_udo.csv'],
    columns: ['udo_id', 'sede_id'] },
  { id: 'az-bi-titoli-provincia', name: 'BI · Titoli per provincia', sourceId: ids['vw_bi_strutture_titoli_scadenze.csv'],
    columns: ['titolo_id', 'sede_id', 'atto_data'] }
];

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(cli, ['quicksight', operation, ...args,
      '--aws-account-id', config.accountId, '--region', config.region,
      '--profile', config.awsProfile, '--output', 'json'], {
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
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
  return `file://${file}`;
}

function columns(dataSet, names) {
  return names.map(name => {
    const column = dataSet.OutputColumns.find(item => item.Name === name);
    assert(column, `${dataSet.Name}: manca ${name}`);
    return { Name: column.Name, Id: column.Id, Type: column.Type,
      ...(column.SubType ? { SubType: column.SubType } : {}) };
  });
}

function request(spec, parent, geo) {
  const sourceColumns = columns(parent, spec.columns);
  const geoColumns = columns(geo, ['sede_id', 'provincia_mappa']);
  assert(sourceColumns.find(item => item.Name === 'sede_id').Type === 'INTEGER');
  assert(geoColumns.find(item => item.Name === 'sede_id').Type === 'INTEGER');
  const prep = {
    SourceTableMap: {
      'source-metric': { DataSet: { DataSetArn: parent.Arn, InputColumns: sourceColumns } },
      'source-geography': { DataSet: { DataSetArn: geo.Arn, InputColumns: geoColumns } }
    },
    TransformStepMap: {
      'import-metric': { ImportTableStep: { Alias: parent.Name,
        Source: { SourceTableId: 'source-metric' } } },
      'import-geography': { ImportTableStep: { Alias: geo.Name,
        Source: { SourceTableId: 'source-geography' } } },
      'rename-geo-key': { RenameColumnsStep: { Alias: 'Chiave sede geografica',
        Source: { TransformOperationId: 'import-geography' },
        RenameColumnOperations: [{ ColumnName: 'sede_id', NewColumnName: 'sede_id_geo' }] } },
      'join-province': { JoinStep: { Alias: 'Provincia della sede',
        LeftOperand: { TransformOperationId: 'import-metric' },
        RightOperand: { TransformOperationId: 'rename-geo-key' },
        Type: 'LEFT', OnClause: '{sede_id} = {sede_id_geo}' } },
      'select-fields': { ProjectStep: { Alias: 'Campi dei KPI territoriali',
        Source: { TransformOperationId: 'join-province' },
        ProjectedColumns: [...spec.columns, 'provincia_mappa'] } }
    },
    DestinationTableMap: { 'territorial-output': { Alias: 'KPI territoriali',
      Source: { TransformOperationId: 'select-fields' } } }
  };
  return { AwsAccountId: config.accountId, DataSetId: spec.id, Name: spec.name,
    ImportMode: 'SPICE', PhysicalTableMap: {}, DataPrepConfiguration: prep,
    SemanticModelConfiguration: { TableMap: { 'territorial-semantic': {
      Alias: 'KPI territoriali', DestinationTableId: 'territorial-output' } } },
    Permissions: [{ Principal: config.userArn, Actions: [
      'quicksight:DescribeDataSet', 'quicksight:DescribeDataSetPermissions',
      'quicksight:PassDataSet', 'quicksight:UpdateDataSet',
      'quicksight:UpdateDataSetPermissions', 'quicksight:DeleteDataSet',
      'quicksight:CreateIngestion', 'quicksight:CancelIngestion',
      'quicksight:DescribeIngestion', 'quicksight:ListIngestions'
    ] }] };
}

const geo = (await aws('describe-data-set', ['--data-set-id', ids['vw_bi_strutture_sedi_geografia.csv']])).DataSet;
for (const spec of specs) {
  const parent = (await aws('describe-data-set', ['--data-set-id', spec.sourceId])).DataSet;
  const filename = `${spec.id}.request.json`;
  const uri = save(filename, request(spec, parent, geo));
  let existing;
  try { existing = (await aws('describe-data-set', ['--data-set-id', spec.id])).DataSet; }
  catch (error) { if (!String(error.message).includes('ResourceNotFound')) throw error; }
  if (existing) {
    const names = new Set(existing.OutputColumns.map(item => item.Name));
    assert([...spec.columns, 'provincia_mappa'].every(name => names.has(name)),
      `${spec.id}: schema già esistente non coerente`);
    if (refresh) {
      const ingestionId = `province-refresh-${Date.now()}`;
      await aws('create-ingestion', ['--data-set-id', spec.id,
        '--ingestion-id', ingestionId]);
      console.log(`${spec.id}: aggiornamento SPICE avviato (${ingestionId})`);
    } else console.log(`${spec.id}: già presente (${existing.OutputColumns.length} campi)`);
  } else if (create) {
    const result = await aws('create-data-set', ['--cli-input-json', uri]);
    console.log(`${spec.id}: creato ${result.Arn}`);
  } else console.log(`${spec.id}: pronto per la creazione`);
}
