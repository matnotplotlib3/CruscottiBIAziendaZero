import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(fs.readFileSync(path.join(here, file), 'utf8').replace(/^\uFEFF/, ''));
const write = (file, value) => fs.writeFileSync(path.join(here, file),
  JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');

const source = read(process.argv[2] || 'transport-analysis.before.snapshot.json');
const config = read('../config.local.json');
if (source.Status !== 200 || source.Definition.Sheets.length !== 6) throw new Error('Analisi inattesa');
const definition = structuredClone(source.Definition);
const sheet = definition.Sheets.find(item => item.SheetId === 'az-mezzi');
if (!sheet || sheet.FilterControls.some(item => item.TextField?.FilterControlId === 'mz-plate-search-control'))
  throw new Error('Foglio mezzi mancante o ricerca targa già configurata');
const dataset = 'vw_bi_mezzi_anagrafica.csv';
const title = sheet.Visuals.find(item => item.KPIVisual?.VisualId === 'mz-titles')?.KPIVisual;
const detail = sheet.Visuals.find(item => item.TableVisual?.VisualId === 'mz-detail')?.TableVisual;
const heading = sheet.TextBoxes.find(item => item.SheetTextBoxId === 'az-mezzi-header');
if (!title || !detail || !heading) throw new Error('Visual mezzi inattesi');

sheet.Name = '03 · Trasporto e Soccorso';
heading.Content = heading.Content.replace('Parco mezzi e provvedimenti', 'Trasporto e Soccorso')
  .replace('Tipologie, anzianità e titoli collegati', 'Mezzi, stato e provvedimenti collegati');

// Ogni riga dell'anagrafica rappresenta un mezzo. Nei CSV verificati la somma
// numero_provvedimenti coincide con i titolo_id distinti. Usare la stessa
// anagrafica permette al filtro targa di aggiornare anche questo indicatore.
const titleMeasure = title.ChartConfiguration.FieldWells.Values[0].NumericalMeasureField;
titleMeasure.FieldId = 'mz-titles-numero-provv-val';
titleMeasure.Column = { DataSetIdentifier: dataset, ColumnName: 'numero_provvedimenti' };
titleMeasure.AggregationFunction = { SimpleNumericalAggregation: 'SUM' };
title.Subtitle.FormatText.PlainText = 'Atti storici collegati ai mezzi selezionati';

// La ricerca deve trovare anche mezzi senza letture chilometriche nel periodo:
// la tabella anagrafica resta consultabile, mentre il periodo continua a valere
// per i grafici che descrivono effettivamente le letture km.
const dateFilter = definition.FilterGroups.find(group => group.FilterGroupId.startsWith('az-mezzi-')
  && group.Filters.some(filter => filter.TimeRangeFilter?.Column?.ColumnName === 'data_km'));
const dateScope = dateFilter?.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations?.find(scope => scope.SheetId === sheet.SheetId);
if (!dateScope?.VisualIds?.includes('mz-detail')) throw new Error('Filtro temporale della tabella non trovato');
dateScope.VisualIds = dateScope.VisualIds.filter(id => id !== 'mz-detail');
detail.Title.FormatText.PlainText = 'Anagrafica dei mezzi per targa';
detail.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: 'Tutti i mezzi nel perimetro selezionato, anche senza lettura km nel periodo' } };

const filterId = 'mz-plate-search-filter';
definition.FilterGroups.push({
  FilterGroupId: 'mz-plate-search', Status: 'ENABLED', CrossDataset: 'SINGLE_DATASET',
  Filters: [{ CategoryFilter: {
    FilterId: filterId, Column: { DataSetIdentifier: dataset, ColumnName: 'targa' },
    Configuration: { CustomFilterConfiguration: {
      MatchOperator: 'CONTAINS', NullOption: 'NON_NULLS_ONLY', SelectAllOptions: 'FILTER_ALL_VALUES'
    } }
  } }],
  ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{
    SheetId: sheet.SheetId, Scope: 'SELECTED_VISUALS', VisualIds: [
      'mz-total', 'mz-active', 'mz-km', 'mz-titles', 'mz-types', 'mz-mileage',
      'mz-territory', 'mz-brand', 'mz-detail'
    ]
  }] } }
});

sheet.FilterControls.unshift({ TextField: {
  FilterControlId: 'mz-plate-search-control', SourceFilterId: filterId, Title: 'Ricerca targa',
  DisplayOptions: { TitleOptions: { Visibility: 'VISIBLE' }, PlaceholderOptions: { Visibility: 'VISIBLE' } }
} });
const elements = sheet.SheetControlLayouts?.[0]?.Configuration?.GridLayout?.Elements;
if (!elements || elements.length !== 4) throw new Error('Layout controlli mezzi inatteso');
for (const element of elements) {
  if (element.ElementId === 'mz-type-filter-control') { element.ColumnIndex = 6; element.RowIndex = 1; }
  if (element.ElementId === 'mz-status-filter-control') { element.ColumnIndex = 0; element.RowIndex = 2; }
}
elements.push({ ElementId: 'mz-plate-search-control', ElementType: 'FILTER_CONTROL',
  ColumnIndex: 0, ColumnSpan: 6, RowIndex: 1, RowSpan: 1 });

write('transport-analysis-update.request.json', { AwsAccountId: config.accountId,
  AnalysisId: config.compactAnalysisId, Name: source.Name,
  Definition: definition, ThemeArn: source.ThemeArn });
console.log(`Pronta ricerca targa nel foglio ${sheet.Name}; ${sheet.FilterControls.length} controlli filtro.`);
