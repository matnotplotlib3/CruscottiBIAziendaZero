import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const snapshot = JSON.parse(fs.readFileSync(path.join(here, 'compact-schemas.snapshot.json'), 'utf8'));
const target = snapshot.datasets.find(item => item.name === 'vw_bi_strutture_sedi_geografia.csv');
if (!target) throw new Error('Dataset geografico compatto non trovato nello snapshot.');
const args = ['quicksight','describe-data-set','--aws-account-id',snapshot.account,'--data-set-id',target.id,
  '--region',snapshot.region,'--profile',config.awsProfile,'--output','json'];
const source = JSON.parse(execFileSync(config.awsCliPath || 'aws', args, { encoding: 'utf8', windowsHide: true })).DataSet;
fs.writeFileSync(path.join(here, 'compact-sites-before.snapshot.json'), JSON.stringify(source, null, 2) + '\n');
const semantic = structuredClone(source.SemanticModelConfiguration);
const table = Object.values(semantic.TableMap)[0];
const existing = table.SemanticMetadata?.ColumnMetadata || [];
const roles = { provincia_denominazione: 'COUNTY', latitudine: 'LATITUDE', longitudine: 'LONGITUDE' };
table.SemanticMetadata = { ...table.SemanticMetadata, ColumnMetadata: [
  ...existing.flatMap(entry => {
    const names = entry.ColumnNames.filter(name => !(name in roles));
    return names.length ? [{ ...entry, ColumnNames: names }] : [];
  }),
  ...Object.entries(roles).map(([name, role]) => ({
    ColumnNames: [name],
    ColumnProperties: [
      ...(existing.find(entry => entry.ColumnNames.includes(name))?.ColumnProperties || []).filter(property => !property.SemanticType),
      { SemanticType: { GeographicalRole: role } }
    ]
  }))
] };
const request = {
  AwsAccountId: snapshot.account, DataSetId: source.DataSetId, Name: source.Name,
  PhysicalTableMap: source.PhysicalTableMap, ImportMode: source.ImportMode,
  DataPrepConfiguration: source.DataPrepConfiguration,
  SemanticModelConfiguration: semantic
};
fs.writeFileSync(path.join(here, 'compact-sites-geo.request.json'), JSON.stringify(request, null, 2) + '\n');
console.log(`Richiesta geografica pronta per ${target.name} (${target.id}).`);
