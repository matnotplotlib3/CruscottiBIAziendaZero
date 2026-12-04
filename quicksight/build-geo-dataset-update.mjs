import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const snapshot = JSON.parse(fs.readFileSync(path.join(here, 'geo-dataset-before.snapshot.json'), 'utf8')).DataSet;
const prep = structuredClone(snapshot.DataPrepConfiguration);
const semantic = structuredClone(snapshot.SemanticModelConfiguration);
const castStepId = Object.keys(prep.TransformStepMap).find(key => prep.TransformStepMap[key].CastColumnTypesStep);
const stepId = 'az-province-geography-20261204';
if (!castStepId) throw new Error('Pipeline geografica inattesa: conversione dei tipi mancante');

prep.TransformStepMap[stepId] ||= { CreateColumnsStep: {
  Alias: 'Province italiane per mappa',
  Source: { TransformOperationId: castStepId },
  Columns: [
    { ColumnId: 'az-provincia-mappa', ColumnName: 'provincia_mappa', Expression: "ifelse({provincia_sigla}='BL','Belluno',{provincia_sigla}='PD','Padova',{provincia_sigla}='RO','Rovigo',{provincia_sigla}='TV','Treviso',{provincia_sigla}='VE','Venezia',{provincia_sigla}='VI','Vicenza',{provincia_sigla}='VR','Verona',NULL)" },
    { ColumnId: 'az-regione-mappa', ColumnName: 'regione_mappa', Expression: "ifelse({provincia_sigla}='BL' OR {provincia_sigla}='PD' OR {provincia_sigla}='RO' OR {provincia_sigla}='TV' OR {provincia_sigla}='VE' OR {provincia_sigla}='VI' OR {provincia_sigla}='VR','Veneto',NULL)" },
    { ColumnId: 'az-paese-mappa', ColumnName: 'paese_mappa', Expression: "'Italy'" }
  ]
} };
for (const destination of Object.values(prep.DestinationTableMap)) destination.Source.TransformOperationId = stepId;
const semanticTable = Object.values(semantic.TableMap)[0];
for (const [name, role] of [['paese_mappa', 'COUNTRY'], ['regione_mappa', 'STATE'], ['provincia_mappa', 'COUNTY']]) {
  if (!semanticTable.SemanticMetadata.ColumnMetadata.some(item => item.ColumnNames?.includes(name))) {
    semanticTable.SemanticMetadata.ColumnMetadata.push({ ColumnNames: [name], ColumnProperties: [{ SemanticType: { GeographicalRole: role } }] });
  }
}
const request = {
  AwsAccountId: '167660772922',
  DataSetId: snapshot.DataSetId,
  Name: snapshot.Name,
  PhysicalTableMap: snapshot.PhysicalTableMap,
  ImportMode: snapshot.ImportMode,
  DataPrepConfiguration: prep,
  SemanticModelConfiguration: semantic
};
fs.writeFileSync(path.join(here, 'geo-dataset-update.request.json'), `${JSON.stringify(request, null, 2)}\n`);
console.log('Aggiornamento dataset geografico pronto');
