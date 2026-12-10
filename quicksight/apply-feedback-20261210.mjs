import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Applica il feedback alla definizione corrente dell'analisi, conservando
// posizionamento, mappe, filtri e modifiche fatte manualmente in QuickSight.
const here = path.dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(fs.readFileSync(path.join(here, name), 'utf8').replace(/^\uFEFF/, ''));
const write = (name, value) => fs.writeFileSync(path.join(here, name),
  JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');
const config = read('../config.local.json');
const analysis = read(process.argv[2] || 'feedback-analysis.snapshot.json');
const dashboard = read(process.argv[3] || 'feedback-dashboard.snapshot.json');
if (analysis.Status !== 200 || dashboard.Status !== 200) throw new Error('Snapshot QuickSight non valido');
const def = structuredClone(analysis.Definition);
if (def.Sheets.length !== 6) throw new Error('Attesi sei fogli');

const visual = id => {
  for (const sheet of def.Sheets) for (const item of sheet.Visuals) {
    const [type, value] = Object.entries(item)[0];
    if (value.VisualId === id) return { sheet, item, type, value };
  }
  throw new Error(`Visual ${id} non trovato`);
};
const title = (v, text) => { v.Title = { Visibility: 'VISIBLE', FormatText: { PlainText: text } }; };
const subtitle = (v, text) => { v.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: text } }; };
const metricNames = new Map();
for (const sheet of def.Sheets) for (const item of sheet.Visuals) {
  const [type, v] = Object.entries(item)[0];
  if (type !== 'KPIVisual') continue;
  if (v.VisualId === 'mz-total') title(v, 'Numero mezzi');
  const name = v.Title?.FormatText?.PlainText || v.VisualId;
  metricNames.set(`KPI ${v.VisualId} corrente`, `${sheet.Name}: ${name} - periodo selezionato`);
  metricNames.set(`KPI ${v.VisualId} precedente`, `${sheet.Name}: ${name} - periodo precedente`);
}
function replaceNames(node) {
  if (!node || typeof node !== 'object') return;
  if (node.ColumnName && metricNames.has(node.ColumnName)) node.ColumnName = metricNames.get(node.ColumnName);
  for (const value of Object.values(node)) replaceNames(value);
}
for (const field of def.CalculatedFields || []) if (metricNames.has(field.Name)) field.Name = metricNames.get(field.Name);
replaceNames(def);

// Esplicita il formato italiano nei singoli campi numerici visualizzati.
const separators = { DecimalSeparator: 'COMMA', ThousandsSeparator: { Symbol: 'DOT', Visibility: 'VISIBLE', GroupingStyle: 'DEFAULT' } };
let formatted = 0;
function formatFields(node) {
  if (!node || typeof node !== 'object') return;
  if (node.NumericalMeasureField) {
    const f = node.NumericalMeasureField;
    const name = f.Column?.ColumnName || '';
    const decimals = /giorn|durata|tempo|saturazione|percent|media|km/i.test(name) && !/mezzo_id/i.test(name) ? 1 : 0;
    f.FormatConfiguration = { FormatConfiguration: { NumberDisplayFormatConfiguration: { NumberScale: 'NONE', DecimalPlacesConfiguration: { DecimalPlaces: decimals }, SeparatorConfiguration: separators } } };
    formatted++;
  }
  if (node.CategoricalMeasureField) {
    node.CategoricalMeasureField.FormatConfiguration = { NumericFormatConfiguration: { NumberDisplayFormatConfiguration: { NumberScale: 'NONE', DecimalPlacesConfiguration: { DecimalPlaces: 0 }, SeparatorConfiguration: separators } } };
    formatted++;
  }
  if (node.DateDimensionField?.FormatConfiguration?.DateTimeFormat === 'MMM yyyy') {
    node.DateDimensionField.FormatConfiguration.DateTimeFormat = 'MM/yyyy';
  }
  for (const value of Object.values(node)) formatFields(value);
}
for (const sheet of def.Sheets) for (const v of sheet.Visuals) formatFields(v);
for (const sheet of def.Sheets) for (const item of sheet.Visuals) {
  const table = item.TableVisual;
  if (!table) continue;
  for (const field of table.ChartConfiguration?.FieldWells?.TableUnaggregatedFieldWells?.Values || []) {
    const column = field.Column?.ColumnName;
    if (!['km', 'giorni_netti', 'durata_ore'].includes(column)) continue;
    field.FormatConfiguration = { NumberFormatConfiguration: { FormatConfiguration: {
      NumberDisplayFormatConfiguration: {
        NumberScale: 'NONE', DecimalPlacesConfiguration: { DecimalPlaces: column === 'km' ? 0 : 1 },
        SeparatorConfiguration: separators
      }
    } } };
    formatted++;
  }
}

// Nelle mappe preserva geocodifica e limiti manuali, allineando solo le legende.
for (const id of ['st-province', 'st-pins']) {
  const legend = visual(id).value.ChartConfiguration.Legend;
  legend.Position = 'BOTTOM';
  legend.Height = '116px';
  legend.ValueFontConfiguration = { FontSize: { Absolute: '11px' } };
}

// Il periodo predefinito 2026 contiene solo titoli di accreditamento.
// Una ciambella a una fetta ripete il KPI: mostra invece la cadenza mensile.
{
  const { item, value: old } = visual('st-title-types');
  const measure = old.ChartConfiguration.FieldWells.PieChartAggregatedFieldWells.Values[0];
  const date = { DateDimensionField: {
    FieldId: 'st-title-types-atto-data-mese',
    Column: { DataSetIdentifier: 'vw_bi_strutture_titoli_scadenze.csv', ColumnName: 'atto_data' },
    DateGranularity: 'MONTH', HierarchyId: 'st-title-types-atto-data-mese', FormatConfiguration: { DateTimeFormat: 'MM/yyyy' }
  } };
  const next = { ...old, ColumnHierarchies: [{ DateTimeHierarchy: { HierarchyId: date.DateDimensionField.HierarchyId, DrillDownFilters: [] } }],
    Title: { Visibility: 'VISIBLE', FormatText: { PlainText: 'Titoli emessi per mese' } },
    Subtitle: { Visibility: 'VISIBLE', FormatText: { PlainText: 'Distribuzione dei titoli nell’intervallo selezionato' } },
    ChartConfiguration: {
      FieldWells: { BarChartAggregatedFieldWells: { Category: [date], Values: [measure], Colors: [] } },
      SortConfiguration: {}, Orientation: 'VERTICAL', BarsArrangement: 'CLUSTERED',
      VisualPalette: { ChartColor: '#187B8C' },
      CategoryLabelOptions: { Visibility: 'VISIBLE', AxisLabelOptions: [{ CustomLabel: 'Mese', ApplyTo: { FieldId: date.DateDimensionField.FieldId, Column: date.DateDimensionField.Column } }] },
      ValueLabelOptions: { Visibility: 'VISIBLE', AxisLabelOptions: [{ CustomLabel: 'Numero titoli', ApplyTo: { FieldId: measure.NumericalMeasureField.FieldId, Column: measure.NumericalMeasureField.Column } }] },
      Legend: { Visibility: 'HIDDEN' }, DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' }
    }
  };
  delete item.PieChartVisual;
  item.BarChartVisual = next;
}

// Etichette ad alto contrasto sul treemap e legenda che esplicita il conteggio.
{
  const c = visual('st-ulss').value.ChartConfiguration;
  c.ColorScale.Colors = ['#417F8C', '#226C83', '#174C69'].map(Color => ({ Color }));
  c.DataLabels = { ...c.DataLabels, LabelColor: '#FFFFFF', LabelFontConfiguration: { FontSize: { Absolute: '12px' } } };
  c.SizeLabelOptions.AxisLabelOptions[0].CustomLabel = 'Numero sedi';
  c.ColorLabelOptions.AxisLabelOptions[0].CustomLabel = 'Numero sedi / ULSS evidenziata';
}

// Per i mezzi il confronto tra Attivi e Cessati è più leggibile normalizzato.
{
  const v = visual('mz-territory').value;
  title(v, 'Stato del parco per tipologia (%)');
  subtitle(v, 'Quote percentuali; passa sui segmenti per i conteggi');
  const c = v.ChartConfiguration;
  c.BarsArrangement = 'STACKED_PERCENT';
  delete c.ValueAxis; // la precedente scala logaritmica non è adatta alle percentuali
  c.ValueLabelOptions.AxisLabelOptions[0].CustomLabel = 'Quota dei mezzi (%)';
}
{
  const v = visual('mz-mileage').value;
  subtitle(v, 'Solo tipologie con letture km nell’intervallo scelto (2026: ambulanze e automediche)');
  v.ChartConfiguration.CategoryAxis = { TickLabelOptions: { LabelOptions: { FontConfiguration: { FontSize: { Absolute: '13px' } } } } };
}
{
  const v = visual('au-days-box').value;
  subtitle(v, 'Mediana, quartili e valori estremi dei tempi per fase');
  v.ChartConfiguration.CategoryAxis = { TickLabelOptions: { LabelOptions: { FontConfiguration: { FontSize: { Absolute: '12px' } } } } };
}

// Un campo calcolato elimina la categoria tecnica "empty" anche nei filtri.
const brandDataSet = 'vw_bi_mezzi_anagrafica.csv';
const brandName = 'Marca del mezzo (descrizione)';
if (!def.CalculatedFields.some(f => f.DataSetIdentifier === brandDataSet && f.Name === brandName))
  def.CalculatedFields.push({ DataSetIdentifier: brandDataSet, Name: brandName,
    Expression: "ifelse(isNull({marca}) OR {marca} = '' OR {marca} = 'empty', 'Marca non presente nei dati', {marca})" });
{
  const v = visual('mz-brand').value;
  const c = v.ChartConfiguration;
  c.FieldWells.BarChartAggregatedFieldWells.Category[0].CategoricalDimensionField.Column.ColumnName = brandName;
  c.CategoryLabelOptions.AxisLabelOptions[0].ApplyTo.Column.ColumnName = brandName;
  c.ValueLabelOptions.AxisLabelOptions[0].CustomLabel = 'Numero mezzi';
}

// Le barre del radar non sono ovvie per tutti: esplicita cosa confronta.
subtitle(visual('vi-capacity').value, 'Ogni asse mostra la saturazione media; confronta le aree dalla legenda');

const request = { AwsAccountId: config.accountId, AnalysisId: config.compactAnalysisId, Name: analysis.Name, Definition: def, ThemeArn: analysis.ThemeArn };
write('feedback-analysis-update.request.json', request);
console.log(`Pronta analisi: ${def.Sheets.length} fogli, ${metricNames.size} etichette KPI, ${formatted} misure formattate.`);
