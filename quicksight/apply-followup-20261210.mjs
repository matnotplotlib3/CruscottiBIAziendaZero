import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(fs.readFileSync(path.join(here, file), 'utf8').replace(/^\uFEFF/, ''));
const write = (file, value) => fs.writeFileSync(path.join(here, file),
  JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');
const config = read('../config.local.json');
const source = read('followup-analysis.snapshot.json');
if (source.Status !== 200 || source.Definition.Sheets.length !== 6) throw new Error('Analisi inattesa');
const d = structuredClone(source.Definition);
const find = id => {
  for (const sheet of d.Sheets) for (const item of sheet.Visuals) {
    const [type, value] = Object.entries(item)[0];
    if (value.VisualId === id) return { sheet, type, value };
  }
  throw new Error(`Visual non trovato: ${id}`);
};
const calc = (DataSetIdentifier, Name, Expression) => {
  if (d.CalculatedFields.some(x => x.Name === Name)) throw new Error(`Campo duplicato: ${Name}`);
  d.CalculatedFields.push({ DataSetIdentifier, Name, Expression });
};
const removeLegendBox = (sheet, id) => {
  sheet.TextBoxes = sheet.TextBoxes.filter(x => x.SheetTextBoxId !== `${id}-legend`);
  const elements = sheet.Layouts[0].Configuration.GridLayout.Elements;
  const index = elements.findIndex(x => x.ElementId === `${id}-legend`);
  if (index < 0) throw new Error(`Legenda non trovata: ${id}`);
  const [legend] = elements.splice(index, 1);
  return legend;
};

// Il tooltip standard del grafico al 100% normalizza anche la misura indicata
// come assoluta. Una colonna distinta fuori dai field wells mostra il conteggio.
{
  const v = find('mz-territory').value;
  const dataset = 'vw_bi_mezzi_anagrafica.csv';
  calc(dataset, 'ID mezzo per conteggio tooltip', '{mezzo_id}');
  const fields = v.ChartConfiguration.Tooltip.FieldBasedTooltip.TooltipFields;
  fields.find(x => x.FieldTooltipItem?.FieldId === 'mz-territory-mezzo_id-val').FieldTooltipItem.Label = 'Quota dei mezzi (%)';
  fields.push({ ColumnTooltipItem: {
    Column: { DataSetIdentifier: dataset, ColumnName: 'ID mezzo per conteggio tooltip' },
    Aggregation: { NumericalAggregationFunction: { SimpleNumericalAggregation: 'DISTINCT_COUNT' } },
    Label: 'Numero mezzi', Visibility: 'VISIBLE'
  } });
  v.Subtitle.FormatText.PlainText = 'Quota percentuale e numero effettivo al passaggio del mouse';
}

// Un boxplot con una sola misura e categoria ha un solo colore. Usiamo una
// misura distinta per categoria: QuickSight espone legenda e colori delle misure.
function categoryMeasures(id, metric, dataset, category, labels, colors) {
  const { sheet, value: v } = find(id);
  const c = v.ChartConfiguration;
  const wells = c.FieldWells.BoxPlotAggregatedFieldWells;
  const format = structuredClone(wells.Values[0].NumericalMeasureField.FormatConfiguration);
  wells.GroupBy = [];
  wells.Values = labels.map((label, index) => {
    const name = label;
    const fieldId = `${id}-category-${index + 1}`;
    calc(dataset, name, `ifelse({${category}} = '${label.replaceAll("'", "''")}', {${metric}}, NULL)`);
    return { NumericalMeasureField: { FieldId: fieldId,
      Column: { DataSetIdentifier: dataset, ColumnName: name },
      FormatConfiguration: structuredClone(format) } };
  });
  c.VisualPalette = { ColorMap: wells.Values.map((x, i) => ({
    Element: { FieldId: x.NumericalMeasureField.FieldId }, Color: colors[i]
  })) };
  c.Legend = { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '80px',
    ValueFontConfiguration: { FontSize: { Absolute: '11px' } } };
  delete c.CategoryAxis;
  delete c.CategoryLabelOptions;
  c.PrimaryYAxisLabelOptions = { Visibility: 'VISIBLE', AxisLabelOptions: [{
    CustomLabel: metric === 'km' ? 'Chilometri' : 'Giorni di lavorazione',
    ApplyTo: { FieldId: wells.Values[0].NumericalMeasureField.FieldId,
      Column: wells.Values[0].NumericalMeasureField.Column }
  }] };
  const removed = removeLegendBox(sheet, id);
  const element = sheet.Layouts[0].Configuration.GridLayout.Elements.find(x => x.ElementId === id);
  element.RowSpan += removed.RowSpan;
  return { sheet, value: v, element };
}
categoryMeasures('mz-mileage', 'km', 'vw_bi_mezzi_anagrafica.csv',
  'mezzo_tipologia_descrizione', ['Ambulanza', 'Automedica', 'Mezzo speciale', 'Unità mobile'],
  ['#0077B6', '#00B4D8', '#4E9A91', '#9B72B8']);
find('mz-mileage').value.Subtitle = { Visibility: 'VISIBLE', FormatText: {
  PlainText: 'Chilometri rilevati per tipologia; categorie senza letture non compaiono'
} };

const authorization = categoryMeasures('au-days-box', 'giorni_netti',
  'vw_bi_control_tower_sintesi_mock.csv', 'fase_corrente',
  ['Verifica formale', 'Istruttoria documentale', 'Richiesta integrazioni', 'Valutazione tecnica'],
  ['#0077B6', '#00B4D8', '#4E9A91', '#9273AD']);
// QuickSight ammette al massimo cinque misure in un boxplot: dividiamo otto fasi
// in due visual, ciascuno con legenda propria e stessa scala/indicatore.
{
  const old = authorization.value;
  const more = structuredClone(old);
  more.VisualId = 'au-days-box-more';
  more.Title.FormatText.PlainText = 'Tempi di lavorazione per fase · fase finale';
  const c = more.ChartConfiguration;
  const dataset = 'vw_bi_control_tower_sintesi_mock.csv';
  const format = structuredClone(c.FieldWells.BoxPlotAggregatedFieldWells.Values[0].NumericalMeasureField.FormatConfiguration);
  const names = ['Programmazione visita', 'Visita eseguita', 'Parere conclusivo', 'Provvedimento'];
  const colors = ['#D49A57', '#C77585', '#407B9D', '#65A894'];
  c.FieldWells.BoxPlotAggregatedFieldWells.Values = names.map((name, i) => {
    const columnName = name;
    const fieldId = `au-days-box-more-category-${i + 1}`;
    calc(dataset, columnName, `ifelse({fase_corrente} = '${name}', {giorni_netti}, NULL)`);
    return { NumericalMeasureField: { FieldId: fieldId,
      Column: { DataSetIdentifier: dataset, ColumnName: columnName },
      FormatConfiguration: structuredClone(format) } };
  });
  c.VisualPalette.ColorMap = c.FieldWells.BoxPlotAggregatedFieldWells.Values.map((x, i) => ({
    Element: { FieldId: x.NumericalMeasureField.FieldId }, Color: colors[i]
  }));
  c.PrimaryYAxisLabelOptions.AxisLabelOptions[0].ApplyTo = {
    FieldId: c.FieldWells.BoxPlotAggregatedFieldWells.Values[0].NumericalMeasureField.FieldId,
    Column: c.FieldWells.BoxPlotAggregatedFieldWells.Values[0].NumericalMeasureField.Column
  };
  authorization.sheet.Visuals.push({ BoxPlotVisual: more });
  authorization.value.Title.FormatText.PlainText = 'Tempi di lavorazione per fase · istruttoria';
  authorization.element.RowSpan = 9;
  authorization.sheet.Layouts[0].Configuration.GridLayout.Elements.push({
    ...structuredClone(authorization.element), ElementId: more.VisualId,
    RowIndex: authorization.element.RowIndex + authorization.element.RowSpan, RowSpan: 9
  });
  for (const group of d.FilterGroups || [])
    for (const scope of group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || [])
      if (scope.SheetId === authorization.sheet.SheetId && scope.VisualIds?.includes('au-days-box'))
        scope.VisualIds.push(more.VisualId);
}

// Un'ora per visita compare più volte (un record per valutatore). Il grafico
// mostra le fasce di durata delle visite eseguite con un conteggio distinto.
{
  const { sheet } = find('vi-duration');
  const i = sheet.Visuals.findIndex(x => x.BoxPlotVisual?.VisualId === 'vi-duration');
  const sourceVisual = sheet.Visuals[i].BoxPlotVisual;
  const legend = removeLegendBox(sheet, 'vi-duration');
  const element = sheet.Layouts[0].Configuration.GridLayout.Elements.find(x => x.ElementId === 'vi-duration');
  element.RowSpan += legend.RowSpan;
  const dataset = 'vw_bi_visite_valutazioni_mock.csv';
  calc(dataset, 'Fascia durata visita',
    "ifelse({durata_ore} < 4, 'Meno di 4 ore', {durata_ore} < 7, 'Da 4 a 6 ore', '7 ore e oltre')");
  const visual = { VisualId: 'vi-duration',
    Title: { Visibility: 'VISIBLE', FormatText: { PlainText: 'Durata delle visite per tipologia' } },
    Subtitle: { Visibility: 'VISIBLE', FormatText: { PlainText: 'Visite eseguite per fascia di durata · conteggio distinto' } },
    ChartConfiguration: {
      FieldWells: { BarChartAggregatedFieldWells: {
        Category: [{ CategoricalDimensionField: {
          FieldId: 'vi-duration-tipo-visita', Column: { DataSetIdentifier: dataset, ColumnName: 'tipo_visita' }
        } }],
        Values: [{ CategoricalMeasureField: {
          FieldId: 'vi-duration-conteggio-visite', Column: { DataSetIdentifier: dataset, ColumnName: 'visita_id' },
          AggregationFunction: 'DISTINCT_COUNT'
        } }],
        Colors: [{ CategoricalDimensionField: {
          FieldId: 'vi-duration-fascia-durata', Column: { DataSetIdentifier: dataset, ColumnName: 'Fascia durata visita' }
        } }]
      } },
      SortConfiguration: {}, Orientation: 'HORIZONTAL', BarsArrangement: 'STACKED',
      VisualPalette: { ColorMap: ['#90E0EF', '#00B4D8', '#0077B6']
        .map((Color, i) => ({ Element: { FieldId: 'vi-duration-fascia-durata',
          FieldValue: ['Meno di 4 ore', 'Da 4 a 6 ore', '7 ore e oltre'][i] }, Color })) },
      CategoryLabelOptions: { Visibility: 'VISIBLE', AxisLabelOptions: [{ CustomLabel: 'Tipologia di visita',
        ApplyTo: { FieldId: 'vi-duration-tipo-visita', Column: { DataSetIdentifier: dataset, ColumnName: 'tipo_visita' } } }] },
      ValueLabelOptions: { Visibility: 'VISIBLE', AxisLabelOptions: [{ CustomLabel: 'Numero visite',
        ApplyTo: { FieldId: 'vi-duration-conteggio-visite', Column: { DataSetIdentifier: dataset, ColumnName: 'visita_id' } } }] },
      Legend: { Visibility: 'VISIBLE', Position: 'BOTTOM', Height: '60px' },
      Tooltip: { TooltipVisibility: 'VISIBLE', SelectedTooltipType: 'BASIC' }
    }
  };
  if (!sourceVisual) throw new Error('Boxplot visite non trovato');
  sheet.Visuals[i] = { BarChartVisual: visual };
  d.FilterGroups.push({
    FilterGroupId: 'vi-duration-only-completed',
    Filters: [{ CategoryFilter: {
      FilterId: 'vi-duration-only-completed-filter',
      Column: { DataSetIdentifier: dataset, ColumnName: 'stato_visita' },
      Configuration: { FilterListConfiguration: {
        MatchOperator: 'CONTAINS', CategoryValues: ['Eseguita'], NullOption: 'NON_NULLS_ONLY'
      } }
    } }],
    ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{
      SheetId: sheet.SheetId, Scope: 'SELECTED_VISUALS', VisualIds: ['vi-duration']
    }] } },
    Status: 'ENABLED', CrossDataset: 'SINGLE_DATASET'
  });
}

// I KPI QuickSight non prevedono un'etichetta personalizzata sotto al valore.
// Un piccolo campo calcolato, mostrato come riga sotto ogni KPI, rende espliciti
// i due intervalli effettivamente confrontati anche quando cambiano i parametri.
const previousStart = "addDateTime(-dateDiff(${DataInizio}, ${DataFine}, 'DD'), 'DD', ${DataInizio})";
const previousEnd = "addDateTime(-1, 'DD', ${DataInizio})";
const currentEnd = "addDateTime(-1, 'DD', ${DataFine})";
const currentStart = '${DataInizio}';
const currentFinish = '${DataFine}';
const day = expression => `formatDate(${expression}, 'dd/MM/yy')`;
const year = expression => `formatDate(${expression}, 'yyyy')`;
const month = expression => `formatDate(${expression}, 'MM/yy')`;
const labelExpression = `ifelse(
  formatDate(${previousStart}, 'MM-dd') = '01-01' AND formatDate(${previousEnd}, 'MM-dd') = '12-31'
    AND formatDate(${currentStart}, 'MM-dd') = '01-01' AND formatDate(${currentEnd}, 'MM-dd') = '12-31',
  concat(${year(previousStart)}, ' vs ', ${year(currentStart)}),
  formatDate(${previousStart}, 'dd') = '01' AND formatDate(addDateTime(1, 'DD', ${previousEnd}), 'dd') = '01'
    AND formatDate(${currentStart}, 'dd') = '01' AND formatDate(${currentFinish}, 'dd') = '01',
  concat(${month(previousStart)}, ' vs ', ${month(currentStart)}),
  concat(${day(previousStart)}, '–', ${day(previousEnd)}, ' vs ', ${day(currentStart)}, '–', ${day(currentEnd)})
)`;
for (const sheet of d.Sheets) {
  const compared = sheet.Visuals.filter(x => x.KPIVisual?.ChartConfiguration?.FieldWells?.TargetValues?.length);
  if (!compared.length) continue;
  const dataset = Object.values(compared[0].KPIVisual.ChartConfiguration.FieldWells.Values[0])[0].Column.DataSetIdentifier;
  const name = `Intervalli confrontati - ${sheet.SheetId}`;
  calc(dataset, name, labelExpression);
  const elements = sheet.Layouts[0].Configuration.GridLayout.Elements;
  for (const element of elements) if (element.RowIndex >= 7) element.RowIndex += 3;
  for (const item of compared) {
    const v = item.KPIVisual;
    v.Subtitle = { Visibility: 'HIDDEN' };
    const old = elements.find(x => x.ElementId === v.VisualId);
    const textId = `${v.VisualId}-period-label`;
    const tableId = `${v.VisualId}-period-values`;
    sheet.TextBoxes.push({ SheetTextBoxId: textId,
      Content: '<text-box><inline font-size="11px" color="#456273">Periodo precedente</inline></text-box>' });
    sheet.Visuals.push({ TableVisual: {
      VisualId: tableId, Title: { Visibility: 'HIDDEN' }, Subtitle: { Visibility: 'HIDDEN' },
      ChartConfiguration: {
        FieldWells: { TableAggregatedFieldWells: { GroupBy: [{ CategoricalDimensionField: {
          FieldId: `${tableId}-field`, Column: { DataSetIdentifier: dataset, ColumnName: name }
        } }], Values: [] } },
        TableOptions: { HeaderStyle: { Visibility: 'HIDDEN' }, CellStyle: {
          BackgroundColor: '#FFFFFF', Height: 25,
          FontConfiguration: { FontSize: { Absolute: '11px' } },
          HorizontalTextAlignment: 'CENTER', VerticalTextAlignment: 'MIDDLE', TextWrap: 'NONE'
        } }
      }
    } });
    const position = { ColumnIndex: old.ColumnIndex, ColumnSpan: old.ColumnSpan };
    elements.push({ ElementId: textId, ElementType: 'TEXT_BOX', ...position, RowIndex: 7, RowSpan: 1 });
    elements.push({ ElementId: tableId, ElementType: 'VISUAL', ...position, RowIndex: 8, RowSpan: 2,
      BackgroundStyle: structuredClone(old.BackgroundStyle), BorderRadius: '8px', Padding: '2px' });
  }
}

write('followup-analysis-update.request.json', { AwsAccountId: config.accountId,
  AnalysisId: config.compactAnalysisId, Name: source.Name,
  Definition: d, ThemeArn: source.ThemeArn });
console.log(`Pronta analisi: ${d.Sheets.length} fogli, ${d.CalculatedFields.length} campi calcolati.`);
