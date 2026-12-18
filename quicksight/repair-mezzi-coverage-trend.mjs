// Corregge la serie storica vuota: i provvedimenti importati non hanno date nel 2026.
// Anteprima: node quicksight/repair-mezzi-coverage-trend.mjs
// Aggiorna l'analisi: node quicksight/repair-mezzi-coverage-trend.mjs --publish
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const run = promisify(execFile);
const analysisId = config.analyses?.mezzi;
const dataset = 'vw_bi_mezzi_anagrafica.csv';
const visualId = 'mz-provisions-trend';
assert(analysisId && config.accountId);

async function aws(operation, args = []) {
  try {
    const { stdout } = await run(config.awsCliPath || 'aws', [
      'quicksight', operation, ...args, '--region', config.region || 'eu-central-1',
      '--profile', config.awsProfile, '--output', 'json'
    ], { windowsHide: true, maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' } });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}

const live = await aws('describe-analysis-definition', [
  '--aws-account-id', config.accountId, '--analysis-id', analysisId]);
const definition = structuredClone(live.Definition);
const sheet = definition.Sheets.find(item => item.SheetId === 'az-mezzi-detail');
const visual = sheet?.Visuals.find(item => item.LineChartVisual?.VisualId === visualId)?.LineChartVisual;
assert(visual, 'Serie mensile non trovata');
const date = { DateDimensionField: {
  FieldId: 'mz-km-coverage-date', Column: { DataSetIdentifier: dataset, ColumnName: 'data_km' },
  DateGranularity: 'MONTH', FormatConfiguration: { DateTimeFormat: 'MM/yyyy' }
} };
const value = { NumericalMeasureField: {
  FieldId: 'mz-km-coverage-mezzi', Column: { DataSetIdentifier: dataset, ColumnName: 'mezzo_id' },
  AggregationFunction: { SimpleNumericalAggregation: 'DISTINCT_COUNT' }
} };
visual.Title = { Visibility: 'VISIBLE', FormatText: { PlainText: 'Mezzi con lettura chilometrica per mese' } };
visual.Subtitle = { Visibility: 'VISIBLE', FormatText: {
  PlainText: 'Numero di mezzi con lettura registrata nel periodo selezionato'
} };
visual.ChartConfiguration.FieldWells.LineChartAggregatedFieldWells = {
  Category: [date], Values: [value], Colors: []
};
visual.ChartConfiguration.XAxisLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
  ApplyTo: { Column: date.DateDimensionField.Column, FieldId: date.DateDimensionField.FieldId },
  CustomLabel: 'Mese'
}] };
visual.ChartConfiguration.PrimaryYAxisLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
  ApplyTo: { Column: value.NumericalMeasureField.Column, FieldId: value.NumericalMeasureField.FieldId },
  CustomLabel: 'Mezzi con lettura'
}] };
delete visual.ColumnHierarchies;

const group = definition.FilterGroups.find(item => item.FilterGroupId === 'mz-provisions-trend-period');
assert(group?.Filters?.length === 1 && group.Filters[0].TimeRangeFilter,
  'Filtro temporale della serie mensile non trovato');
assert(group.ScopeConfiguration.SelectedSheets.SheetVisualScopingConfigurations.some(item =>
  item.SheetId === sheet.SheetId && item.VisualIds?.includes(visualId)),
  'Il filtro non è collegato al visual');
group.Filters[0].TimeRangeFilter.Column = { DataSetIdentifier: dataset, ColumnName: 'data_km' };

const requestFile = path.join(here, 'repair-mezzi-coverage-trend.request.json');
const payload = { AwsAccountId: config.accountId, AnalysisId: analysisId,
  Name: live.Name, Definition: definition, ThemeArn: live.ThemeArn };
fs.writeFileSync(requestFile, JSON.stringify(payload, null, 2).replace(/[^\x00-\x7f]/g,
  character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`));
console.log(`Pronta correzione di ${visualId}: letture chilometriche, filtro su data_km.`);
if (!process.argv.includes('--publish')) process.exit(0);

await aws('update-analysis', ['--cli-input-json', `file://${requestFile}`]);
for (let attempt = 0; attempt < 30; attempt++) {
  const response = await aws('describe-analysis', [
    '--aws-account-id', config.accountId, '--analysis-id', analysisId]);
  const status = response.Analysis.Status;
  if (['UPDATE_SUCCESSFUL', 'CREATION_SUCCESSFUL'].includes(status)) {
    console.log('Analisi Trasporto e Soccorso aggiornata.');
    process.exit(0);
  }
  if (['UPDATE_FAILED', 'CREATION_FAILED'].includes(status)) {
    throw new Error(JSON.stringify(response.Analysis.Errors || []));
  }
  await new Promise(resolve => setTimeout(resolve, 2000));
}
throw new Error('Aggiornamento analisi non terminato in tempo.');
