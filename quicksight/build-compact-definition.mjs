import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { biPalette, quicksightTheme, ulssColors } from '../web/quicksight-theme.js';
import { analysisOwnerActions, dashboardOwnerActions } from './owner-permissions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const snapshot = JSON.parse(fs.readFileSync(path.join(here, 'compact-schemas.snapshot.json'), 'utf8'));
const dataset = {
  ct: 'vw_bi_control_tower_sintesi_mock.csv',
  events: 'vw_bi_control_tower_eventi_mock.csv',
  subjects: 'vw_bi_strutture_anagrafica.csv',
  sites: 'vw_bi_strutture_sedi_geografia.csv',
  udo: 'vw_bi_strutture_sedi_udo.csv',
  functions: 'vw_bi_strutture_funzioni.csv',
  titles: 'vw_bi_strutture_titoli_scadenze.csv',
  vehicles: 'vw_bi_mezzi_anagrafica.csv',
  vehicleTitles: 'vw_bi_mezzi_provvedimenti.csv',
  requests: 'vw_bi_accreditamenti_richieste_pareri_mock.csv',
  evaluators: 'vw_bi_valutatori_capacita_mock.csv',
  visits: 'vw_bi_visite_valutazioni_mock.csv',
  nc: 'vw_bi_non_conformita_prescrizioni_mock.csv'
};
const byName = new Map(snapshot.datasets.map(item => [item.name, item]));
const dashboardId = config.compactDashboardId || 'az-governance-bi-compact';
const analysisId = config.compactAnalysisId || 'az-governance-bi-compact';
const themeArn = `arn:aws:quicksight:${snapshot.region}:${snapshot.account}:theme/az-governance-bi-theme`;
const definition = {
  DataSetIdentifierDeclarations: snapshot.datasets.map(item => ({ Identifier: item.name, DataSetArn: item.arn })),
  ParameterDeclarations: [
    { StringParameterDeclaration: { Name: 'ProvinciaFocus', ParameterValueType: 'SINGLE_VALUED', DefaultValues: { StaticValues: ['TUTTE'] } } },
    { StringParameterDeclaration: { Name: 'UlssFocus', ParameterValueType: 'SINGLE_VALUED', DefaultValues: { StaticValues: ['TUTTE'] } } },
    { DateTimeParameterDeclaration: { Name: 'DataInizio', TimeGranularity: 'DAY', DefaultValues: { RollingDate: { Expression: "truncDate('YYYY', now())" } } } },
    { DateTimeParameterDeclaration: { Name: 'DataFine', TimeGranularity: 'DAY', DefaultValues: { RollingDate: { Expression: "addDateTime(1, 'YYYY', truncDate('YYYY', now()))" } } } }
  ],
  CalculatedFields: [
    { DataSetIdentifier: dataset.ct, Name: 'Pratica aperta', Expression: "ifelse({stato_corrente}='Concluso' OR {stato_corrente}='Annullato',0,1)" },
    { DataSetIdentifier: dataset.ct, Name: 'Pratica a rischio', Expression: "ifelse({classe_rischio_sla}='Fuori SLA' OR {classe_rischio_sla}='Alto' OR {classe_rischio_sla}='Medio',1,0)" },
    { DataSetIdentifier: dataset.ct, Name: 'Pratica fuori SLA', Expression: "ifelse({classe_rischio_sla}='Fuori SLA',1,0)" },
    { DataSetIdentifier: dataset.ct, Name: 'Totale pratiche', Expression: '1' },
    { DataSetIdentifier: dataset.events, Name: 'Fase ordinata', Expression: "ifelse({ordine_fase}=1,'01 · Protocollo',{ordine_fase}=2,'02 · Verifica formale',{ordine_fase}=3,'03 · Istruttoria',{ordine_fase}=4,'04 · Integrazioni',{ordine_fase}=5,'05 · Valutazione',{ordine_fase}=6,'06 · Pianif. visita',{ordine_fase}=7,'07 · Visita','08 · Parere')" },
    { DataSetIdentifier: dataset.events, Name: 'Data scadenza evento', Expression: "parseDate({data_scadenza},'yyyy-MM-dd')" },
    { DataSetIdentifier: dataset.sites, Name: 'Coordinate valide', Expression: 'ifelse({sede_id}=4671 AND {longitudine}<10,0,1)' },
    { DataSetIdentifier: dataset.sites, Name: 'ULSS breve', Expression: "ifelse({ulss_id}=1,'ULSS 1',{ulss_id}=2,'ULSS 2',{ulss_id}=3,'ULSS 3',{ulss_id}=4,'ULSS 4',{ulss_id}=5,'ULSS 5',{ulss_id}=6,'ULSS 6',{ulss_id}=7,'ULSS 7',{ulss_id}=8,'ULSS 8',{ulss_id}=9,'ULSS 9','Non assegnata')" },
    { DataSetIdentifier: dataset.sites, Name: 'ULSS visibile', Expression: "ifelse(${UlssFocus}='TUTTE' OR {ulss_nome}=${UlssFocus},1,0)" },
    { DataSetIdentifier: dataset.sites, Name: 'Intensità ULSS', Expression: "ifelse(${UlssFocus}='TUTTE',1,ifelse({ulss_nome}=${UlssFocus},100000,1))" },
    { DataSetIdentifier: dataset.requests, Name: 'Richiesta con integrazione', Expression: "ifelse({flag_integrazione_aperta}='true',{richiesta_id},NULL)" },
    { DataSetIdentifier: dataset.vehicles, Name: 'Mezzo attivo', Expression: "ifelse({mezzo_stato_descrizione}='Attivo',1,0)" },
    { DataSetIdentifier: dataset.sites, Name: 'Provincia visibile', Expression: "ifelse(${ProvinciaFocus}='TUTTE' OR {provincia_mappa}=${ProvinciaFocus},1,0)" }
  ],
  Sheets: [], FilterGroups: []
};

function column(ds, name) {
  if (!byName.get(ds)?.columns.some(item => item.name === name)) throw new Error(`Colonna non presente in ${ds}: ${name}`);
  return { DataSetIdentifier: ds, ColumnName: name };
}
function type(ds, name) { return byName.get(ds).columns.find(item => item.name === name)?.type; }
function id(visualId, name, suffix) { return `${visualId}-${name}-${suffix}`.replace(/[^a-zA-Z0-9_-]/g, '-'); }
function dim(ds, name, visualId, granularity = 'DAY', calculated = false) {
  const field = { FieldId: id(visualId, name, 'dim'), Column: calculated ? { DataSetIdentifier: ds, ColumnName: name } : column(ds, name) };
  const kind = calculated ? (name === 'Data scadenza evento' ? 'DATETIME' : 'STRING') : type(ds, name);
  if (kind === 'DATETIME') return { DateDimensionField: { ...field, DateGranularity: granularity, FormatConfiguration: { DateTimeFormat: granularity === 'MONTH' ? 'MMM yyyy' : 'dd/MM/yyyy' } } };
  if (kind === 'STRING' || calculated) return { CategoricalDimensionField: field };
  return { NumericalDimensionField: field };
}
function val(ds, name, visualId, aggregate = 'COUNT', calculated = false) {
  const field = { FieldId: id(visualId, name, 'val'), Column: calculated ? { DataSetIdentifier: ds, ColumnName: name } : column(ds, name) };
  const kind = calculated && name === 'Richiesta con integrazione' ? 'STRING' : type(ds, name);
  if (kind === 'STRING') return { CategoricalMeasureField: { ...field, AggregationFunction: aggregate } };
  return { NumericalMeasureField: { ...field, AggregationFunction: { SimpleNumericalAggregation: aggregate } } };
}
const axisNames = {
  procedimento_id: 'Procedimenti', richiesta_id: 'Richieste', visita_id: 'Visite',
  sede_id: 'Sedi', mezzo_id: 'Mezzi', titolo_id: 'Provvedimenti',
  scadenza_id: 'Attività', giorni_netti: 'Giorni di lavorazione',
  km: 'Chilometri', durata_ore: 'Ore', data_avvio: 'Mese di avvio',
  data_presentazione: 'Mese di presentazione', data_pianificata: 'Mese della visita',
  fase_corrente: 'Fase corrente', stato_corrente: 'Stato pratica',
  mezzo_tipologia_descrizione: 'Tipologia di mezzo', mezzo_stato_descrizione: 'Stato mezzo',
  tipo_visita: 'Tipologia di visita', parere_ente: 'Ente del parere',
  competenza_prevalente: 'Competenza', ulss_nome: 'ULSS',
  'Data scadenza evento': 'Settimana di scadenza'
};
function axisLabel(ds, field, visualId, suffix = 'dim', calculated = false) {
  const label = axisNames[field] || field.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
  return { Visibility: 'VISIBLE', AxisLabelOptions: [{ ApplyTo: { Column: calculated ? { DataSetIdentifier: ds, ColumnName: field } : column(ds, field), FieldId: id(visualId, field, suffix) }, CustomLabel: label }] };
}
function caption(text) { return { Visibility: 'VISIBLE', FormatText: { PlainText: text } }; }
function visual(kind, visualId, title, wells, extra = {}) {
  return { [kind]: { VisualId: visualId, Title: caption(title), ChartConfiguration: { FieldWells: wells, ...extra } } };
}
const comparisonKpis = new Set();
function kpi(visualId, title, ds, field, aggregate, subtitle, trendDate) {
  const comparison = trendDate ? (typeof trendDate === 'string' ? { name: trendDate } : trendDate) : null;
  const base = val(ds, field, visualId, aggregate, ['Pratica aperta','Pratica a rischio','Pratica fuori SLA','Mezzo attivo','Richiesta con integrazione'].includes(field));
  let wells = { Values: [base] };
  if (comparison) {
    const date = `{${comparison.name}}`;
    const measure = `{${field}}`;
    const current = `KPI ${visualId} corrente`;
    const previous = `KPI ${visualId} precedente`;
    const previousStart = "addDateTime(-dateDiff(${DataInizio}, ${DataFine}, 'DD'), 'DD', ${DataInizio})";
    definition.CalculatedFields.push(
      { DataSetIdentifier: ds, Name: current, Expression: `ifelse(${date} >= \${DataInizio} AND ${date} < \${DataFine}, ${measure}, NULL)` },
      { DataSetIdentifier: ds, Name: previous, Expression: `ifelse(${date} >= ${previousStart} AND ${date} < \${DataInizio}, ${measure}, NULL)` }
    );
    const calculatedMeasure = (name, suffix) => {
      const item = { FieldId: `${visualId}-${suffix}-val`, Column: { DataSetIdentifier: ds, ColumnName: name } };
      return base.CategoricalMeasureField
        ? { CategoricalMeasureField: { ...item, AggregationFunction: aggregate } }
        : { NumericalMeasureField: { ...item, AggregationFunction: { SimpleNumericalAggregation: aggregate } } };
    };
    wells = { Values: [calculatedMeasure(current, 'current')], TargetValues: [calculatedMeasure(previous, 'previous')] };
    comparisonKpis.add(visualId);
  }
  const chart = {
    FieldWells: wells,
    KPIOptions: { PrimaryValueFontConfiguration: { FontSize: { Absolute: '30px' } }, ...(comparison ? { PrimaryValueDisplayType: 'ACTUAL', Comparison: { ComparisonMethod: 'PERCENT_DIFFERENCE' }, SecondaryValue: { Visibility: 'VISIBLE' }, VisualLayoutOptions: { StandardLayout: { Type: 'VERTICAL' } } } : {}) }
  };
  return { KPIVisual: { VisualId: visualId, Title: caption(title), Subtitle: caption(subtitle), ChartConfiguration: chart } };
}
function bar(visualId, title, ds, category, value, aggregate = 'COUNT', orientation = 'HORIZONTAL') {
  return visual('BarChartVisual', visualId, title, { BarChartAggregatedFieldWells: { Category: [dim(ds, category, visualId)], Values: [val(ds, value, visualId, aggregate)] } },
    { Orientation: orientation, BarsArrangement: 'CLUSTERED', DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' }, VisualPalette: { ChartColor: biPalette.brightTealBlue }, CategoryLabelOptions: axisLabel(ds, category, visualId), ValueLabelOptions: axisLabel(ds, value, visualId, 'val'), Legend: { Visibility: 'HIDDEN' } });
}
function stackedBar(visualId, title, ds, category, color, value) {
  return visual('BarChartVisual', visualId, title, { BarChartAggregatedFieldWells: { Category: [dim(ds, category, visualId)], Colors: [dim(ds, color, visualId)], Values: [val(ds, value, visualId, 'DISTINCT_COUNT')] } },
    { Orientation: 'HORIZONTAL', BarsArrangement: 'STACKED', DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' }, CategoryLabelOptions: axisLabel(ds, category, visualId), ColorLabelOptions: axisLabel(ds, color, visualId), ValueLabelOptions: axisLabel(ds, value, visualId, 'val'), Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '70px', ValueFontConfiguration: { FontSize: { Absolute: '11px' } } }, VisualPalette: { ColorMap: [
      { Element: { FieldId: id(visualId, color, 'dim'), FieldValue: 'Attivo' }, Color: biPalette.turquoiseSurf },
      { Element: { FieldId: id(visualId, color, 'dim'), FieldValue: 'Cessato' }, Color: biPalette.coral }
    ] } });
}
function pie(visualId, title, ds, category, value, aggregate = 'COUNT') {
  return visual('PieChartVisual', visualId, title, { PieChartAggregatedFieldWells: { Category: [dim(ds, category, visualId)], Values: [val(ds, value, visualId, aggregate)] } },
    { DonutOptions: { ArcOptions: { ArcThickness: 'MEDIUM' } }, DataLabels: { Visibility: 'VISIBLE', LabelContent: 'PERCENT', Overlap: 'DISABLE_OVERLAP' }, CategoryLabelOptions: axisLabel(ds, category, visualId), ValueLabelOptions: axisLabel(ds, value, visualId, 'val'), Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '110px', ValueFontConfiguration: { FontSize: { Absolute: '11px' } } } });
}
function line(visualId, title, ds, date, value, aggregate = 'COUNT') {
  return visual('LineChartVisual', visualId, title, { LineChartAggregatedFieldWells: { Category: [dim(ds, date, visualId, 'MONTH')], Values: [val(ds, value, visualId, aggregate)] } },
    { DataLabels: { Visibility: 'HIDDEN' }, VisualPalette: { ChartColor: biPalette.brightTealBlue }, XAxisLabelOptions: axisLabel(ds, date, visualId), PrimaryYAxisLabelOptions: axisLabel(ds, value, visualId, 'val'), Legend: { Visibility: 'HIDDEN' },
      ReferenceLines: [{ Status: 'ENABLED', DataConfiguration: { AxisBinding: 'PRIMARY_YAXIS', DynamicConfiguration: { Column: column(ds, value), MeasureAggregationFunction: type(ds, value) === 'STRING' ? { CategoricalAggregationFunction: aggregate } : { NumericalAggregationFunction: { SimpleNumericalAggregation: aggregate } }, Calculation: { SimpleNumericalAggregation: 'AVERAGE' } } }, StyleConfiguration: { Color: biPalette.coral, Pattern: 'DASHED' }, LabelConfiguration: { CustomLabelConfiguration: { CustomLabel: 'Media:' }, ValueLabelConfiguration: { RelativePosition: 'AFTER_CUSTOM_LABEL' }, HorizontalPosition: 'RIGHT', VerticalPosition: 'ABOVE' } }] });
}
function heatmap(visualId, title, ds, row, period, value, aggregate = 'COUNT', granularity = 'MONTH', calculatedDate = false) {
  return visual('HeatMapVisual', visualId, title, { HeatMapAggregatedFieldWells: { Rows: [dim(ds, row, visualId)], Columns: [dim(ds, period, visualId, granularity, calculatedDate)], Values: [val(ds, value, visualId, aggregate)] } },
    { DataLabels: { Visibility: 'HIDDEN' }, RowLabelOptions: axisLabel(ds, row, visualId), ColumnLabelOptions: axisLabel(ds, period, visualId, 'dim', calculatedDate), Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '46px' }, ColorScale: { ColorFillType: 'GRADIENT', Colors: [{ Color: biPalette.lightCyan }, { Color: biPalette.frostedBlue }, { Color: biPalette.brightTealBlue }] } });
}
function box(visualId, title, ds, group, value) {
  return visual('BoxPlotVisual', visualId, title, { BoxPlotAggregatedFieldWells: { GroupBy: [dim(ds, group, visualId)], Values: [{ NumericalMeasureField: { FieldId: id(visualId, value, 'val'), Column: column(ds, value) } }] } },
    { BoxPlotOptions: { OutlierVisibility: 'VISIBLE', StyleOptions: { FillStyle: 'SOLID' } }, CategoryLabelOptions: axisLabel(ds, group, visualId), PrimaryYAxisLabelOptions: axisLabel(ds, value, visualId, 'val'), Legend: { Visibility: 'HIDDEN' }, VisualPalette: { ChartColor: biPalette.brightTealBlue } });
}
function sankey(visualId, title, ds, source, destination, weight, aggregate = 'COUNT') {
  return visual('SankeyDiagramVisual', visualId, title, { SankeyDiagramAggregatedFieldWells: { Source: [dim(ds, source, visualId)], Destination: [dim(ds, destination, visualId)], Weight: [val(ds, weight, visualId, aggregate)] } },
    { DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' } });
}
function radar(visualId, title, ds, category, color, value) {
  return visual('RadarChartVisual', visualId, title, { RadarChartAggregatedFieldWells: { Category: [dim(ds, category, visualId)], Color: [dim(ds, color, visualId)], Values: [val(ds, value, visualId, 'AVERAGE')] } },
    { Shape: 'POLYGON', AxesRangeScale: 'SHARED', AlternateBandColorsVisibility: 'HIDDEN', CategoryAxis: { TickLabelOptions: { LabelOptions: { Visibility: 'VISIBLE' } } }, BaseSeriesSettings: { AreaStyleSettings: { Visibility: 'VISIBLE' } }, Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '110px', ValueFontConfiguration: { FontSize: { Absolute: '11px' } } } });
}
function funnel(visualId, title, ds, category, value) {
  return visual('FunnelChartVisual', visualId, title, { FunnelChartAggregatedFieldWells: { Category: [dim(ds, category, visualId, 'DAY', true)], Values: [val(ds, value, visualId, 'DISTINCT_COUNT')] } },
    { DataLabelOptions: { Visibility: 'VISIBLE', CategoryLabelVisibility: 'VISIBLE', MeasureLabelVisibility: 'VISIBLE', MeasureDataLabelStyle: 'VALUE_AND_PERCENTAGE_BY_PREVIOUS_STAGE', Position: 'INSIDE', LabelColor: '#FFFFFF', LabelFontConfiguration: { FontSize: { Absolute: '12px' } } } });
}
function treemap(visualId, title, ds, group, value, aggregate = 'COUNT', focusColor = false) {
  const colorField = focusColor ? 'Intensità ULSS' : value;
  const colorVisualId = `${visualId}-color`;
  const item = visual('TreeMapVisual', visualId, title, { TreeMapAggregatedFieldWells: { Groups: [dim(ds, group, visualId)], Sizes: [val(ds, value, visualId, aggregate)], Colors: [val(ds, colorField, colorVisualId, focusColor ? 'SUM' : aggregate, focusColor)] } },
    { DataLabels: { Visibility: 'VISIBLE', Overlap: 'DISABLE_OVERLAP' }, ColorScale: { ColorFillType: 'GRADIENT', Colors: [{ Color: biPalette.lightCyan }, { Color: biPalette.turquoiseSurf }, { Color: biPalette.brightTealBlue }] }, GroupLabelOptions: axisLabel(ds, group, visualId), SizeLabelOptions: axisLabel(ds, value, visualId, 'val'), ColorLabelOptions: axisLabel(ds, colorField, colorVisualId, 'val', focusColor), Legend: { Position: 'BOTTOM', Visibility: focusColor ? 'HIDDEN' : 'VISIBLE', Height: '54px' } });
  if (focusColor) item.TreeMapVisual.Subtitle = caption('Dimensione e colore = numero di sedi · la ULSS selezionata risalta');
  return item;
}
function siteTooltip(visualId, { province = false } = {}) {
  const ds = dataset.sites;
  const uniqueValue = (name, label) => ({ ColumnTooltipItem: {
    Column: column(ds, name), Label: label, Visibility: 'VISIBLE',
    Aggregation: { AttributeAggregationFunction: { SimpleAttributeAggregation: 'UNIQUE_VALUE', ValueForMultipleValues: 'Più sedi nello stesso punto' } }
  } });
  return { SelectedTooltipType: 'DETAILED', TooltipVisibility: 'VISIBLE', FieldBasedTooltip: {
    TooltipTitleType: 'NONE', AggregationVisibility: 'HIDDEN', TooltipFields: [
      uniqueValue('denominazione', 'Sede'),
      uniqueValue('comune_denominazione', 'Comune'),
      { FieldTooltipItem: { FieldId: id(visualId, 'latitudine', 'dim'), Visibility: 'HIDDEN' } },
      { FieldTooltipItem: { FieldId: id(visualId, 'longitudine', 'dim'), Visibility: 'HIDDEN' } },
      ...(province ? [{ FieldTooltipItem: { FieldId: id(visualId, 'provincia_mappa', 'dim'), Label: 'Provincia', Visibility: 'VISIBLE' } }] : [uniqueValue('ulss_nome', 'ULSS')]),
      { FieldTooltipItem: { FieldId: id(visualId, 'sede_id', 'val'), Label: 'Sedi nel punto', Visibility: 'VISIBLE' } }
    ]
  } };
}
function provinceMap(visualId, title) {
  const ds = dataset.sites;
  const chart = visual('GeospatialMapVisual', visualId, title, { GeospatialMapAggregatedFieldWells: {
    Geospatial: [dim(ds, 'latitudine', visualId), dim(ds, 'longitudine', visualId)],
    Colors: [dim(ds, 'provincia_mappa', visualId)],
    Values: [val(ds, 'sede_id', visualId, 'COUNT')]
  } }, { MapStyleOptions: { BaseMapStyle: 'LIGHT_GRAY' }, PointStyleOptions: { SelectedPointStyle: 'POINT' }, WindowOptions: { MapZoomMode: 'AUTO' }, Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '72px' }, Tooltip: siteTooltip(visualId, { province: true }) });
  chart.GeospatialMapVisual.Subtitle = caption('Sedi colorate per provincia · clicca un punto per filtrare');
  chart.GeospatialMapVisual.Actions = [{ CustomActionId: `${visualId}-province-filter`, Name: 'Esplora provincia', Trigger: 'DATA_POINT_CLICK', Status: 'ENABLED', ActionOperations: [
    { NavigationOperation: { LocalNavigationConfiguration: { TargetSheetId: 'az-strutture' } } },
    { SetParametersOperation: { ParameterValueConfigurations: [{ DestinationParameterName: 'ProvinciaFocus', Value: { SourceField: id(visualId, 'provincia_mappa', 'dim') } }] } }
  ] }];
  return chart;
}
function pinMap(visualId, title) {
  return visual('GeospatialMapVisual', visualId, title, { GeospatialMapAggregatedFieldWells: { Geospatial: [dim(dataset.sites, 'latitudine', visualId), dim(dataset.sites, 'longitudine', visualId)], Colors: [dim(dataset.sites, 'ULSS breve', visualId, 'DAY', true)], Values: [val(dataset.sites, 'sede_id', visualId, 'COUNT')] } },
    { MapStyleOptions: { BaseMapStyle: 'LIGHT_GRAY' }, PointStyleOptions: { SelectedPointStyle: 'POINT' }, WindowOptions: { MapZoomMode: 'AUTO' }, Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '116px', ValueFontConfiguration: { FontSize: { Absolute: '11px' } } }, VisualPalette: { ColorMap: ulssColors.map((color, index) => ({ Element: { FieldId: id(visualId, 'ULSS breve', 'dim'), FieldValue: `ULSS ${index + 1}` }, Color: color })).concat([{ Element: { FieldId: id(visualId, 'ULSS breve', 'dim'), FieldValue: 'Non assegnata' }, Color: '#78898D' }]) }, Tooltip: siteTooltip(visualId) });
}
const labels = {
  numero_procedimento: 'Pratica', tipologia_procedimento: 'Tipo procedimento', denominazione_soggetto: 'Soggetto', stato_corrente: 'Stato', fase_corrente: 'Fase', data_scadenza_sla: 'Scadenza SLA', giorni_netti: 'Giorni netti',
  denominazione: 'Denominazione', provincia_sigla: 'Provincia', provincia_denominazione: 'Provincia', comune_denominazione: 'Comune', ulss_nome: 'ULSS', sede_stato_descrizione: 'Stato sede',
  targa: 'Targa', mezzo_tipologia_descrizione: 'Tipologia', mezzo_stato_descrizione: 'Stato', marca_modello: 'Marca / modello', ultima_revisione: 'Ultima revisione',
  richiesta_id: 'Richiesta', tipo_richiesta: 'Tipo', stato_richiesta: 'Stato', parere_id: 'Parere', parere_ente: 'Ente parere', parere_stato: 'Stato parere',
  visita_id: 'Visita', tipo_visita: 'Tipo', stato_visita: 'Stato', data_pianificata: 'Data visita', esito_visita: 'Esito', assegnazione_id: 'Assegnazione', valutatore_id: 'Valutatore',
  scadenza_id: 'Attività', descrizione_azione: 'Azione', 'Data scadenza evento': 'Scadenza', stato_azione: 'Stato', priorita: 'Priorità', responsabile_azione: 'Responsabile'
};
function table(visualId, title, ds, names) {
  const columns = names.map(name => {
    const calculatedDate = name === 'Data scadenza evento';
    return { FieldId: id(visualId, name, 'col'), Column: calculatedDate ? { DataSetIdentifier: ds, ColumnName: name } : column(ds, name), ...((calculatedDate || type(ds, name) === 'DATETIME') ? { FormatConfiguration: { DateTimeFormatConfiguration: { DateTimeFormat: 'DD/MM/YYYY' } } } : {}) };
  });
  return visual('TableVisual', visualId, title, { TableUnaggregatedFieldWells: { Values: columns } }, { FieldOptions: { SelectedFieldOptions: names.map(name => ({ FieldId: id(visualId, name, 'col'), CustomLabel: labels[name] || name.replaceAll('_', ' '), Width: name === 'denominazione' || name === 'denominazione_soggetto' ? '255px' : '155px' })), PinnedFieldOptions: { PinnedLeftFields: [id(visualId, names[0], 'col')] } }, TableOptions: { HeaderStyle: { BackgroundColor: biPalette.deepTwilight, FontConfiguration: { FontColor: '#FFFFFF', FontSize: { Absolute: '13px' } }, Height: 42, TextWrap: 'WRAP', VerticalTextAlignment: 'MIDDLE' }, CellStyle: { BackgroundColor: '#FFFFFF', FontConfiguration: { FontColor: '#172B59', FontSize: { Absolute: '13px' } }, Height: 40, VerticalTextAlignment: 'MIDDLE', TextWrap: 'NONE' }, RowAlternateColorOptions: { Status: 'ENABLED', RowAlternateColors: ['#F4FAFD'] } } });
}
function element(visualId, type, col, width, row, height, background = '#FFFFFF') {
  return { ElementId: visualId, ElementType: type, ColumnIndex: col, ColumnSpan: width, RowIndex: row, RowSpan: height, BackgroundStyle: { Visibility: 'VISIBLE', Color: background }, BorderRadius: '8px', Padding: '14px' };
}
function sheet(sheetId, name, heading, subtitle, kpis, charts, placements, detail) {
  const headerId = `${sheetId}-header`;
  const header = { SheetTextBoxId: headerId, Content: `<text-box><inline font-size="22px" color="${biPalette.deepTwilight}"><b>${heading}</b></inline><br/><inline font-size="12px" color="#39577A">${subtitle} · campione misto, componenti sintetiche dichiarate</inline></text-box>` };
  const visualId = item => Object.values(item)[0].VisualId;
  const elements = [element(headerId, 'TEXT_BOX', 0, 36, 0, 2, biPalette.lightCyan)];
  kpis.forEach((item, index) => elements.push(element(visualId(item), 'VISUAL', index * 9, 9, 2, 5, index === 0 ? '#E2F6FC' : '#FFFFFF')));
  charts.forEach((item, index) => elements.push(element(visualId(item), 'VISUAL', ...placements[index], index === 0 ? '#F4FAFD' : '#FFFFFF')));
  elements.push(element(visualId(detail), 'VISUAL', 0, 36, Math.max(...placements.map(([, , row, height]) => row + height)), 16));
  definition.Sheets.push({ SheetId: sheetId, Name: name, ContentType: 'INTERACTIVE', TextBoxes: [header], Visuals: [...kpis, ...charts, detail], Layouts: [{ Configuration: { GridLayout: { Elements: elements, CanvasSizeOptions: { ScreenCanvasSizeOptions: { ResizeOption: 'RESPONSIVE' } } } } }] });
}
function categoryFilter(filterId, ds, field, values, sheetId, targetIds, operator = 'CONTAINS') {
  definition.FilterGroups.push({ FilterGroupId: filterId, CrossDataset: 'SINGLE_DATASET', Status: 'ENABLED', Filters: [{ CategoryFilter: { FilterId: `${filterId}-filter`, Column: column(ds, field), Configuration: { FilterListConfiguration: { MatchOperator: operator, CategoryValues: values, NullOption: 'NON_NULLS_ONLY' } } } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{ SheetId: sheetId, Scope: targetIds ? 'SELECTED_VISUALS' : 'ALL_VISUALS', ...(targetIds ? { VisualIds: targetIds } : {}) }] } } });
}
function layoutControls(target) {
  const elements = [
    ...(target.ParameterControls || []).map(item => ({ ElementId: Object.values(item)[0].ParameterControlId, ElementType: 'PARAMETER_CONTROL' })),
    ...(target.FilterControls || []).map(item => ({ ElementId: Object.values(item)[0].FilterControlId, ElementType: 'FILTER_CONTROL' }))
  ].map((item, index) => ({ ...item, ColumnIndex: (index % 2) * 6, ColumnSpan: 6, RowIndex: Math.floor(index / 2), RowSpan: 1 }));
  target.SheetControlLayouts = [{ Configuration: { GridLayout: { Elements: elements, CanvasSizeOptions: { ScreenCanvasSizeOptions: { ResizeOption: 'RESPONSIVE' } } } } }];
}
function control(sheetId, controlId, ds, field, title, { type = 'MULTI_SELECT', defaultValues = [], targetIds = null } = {}) {
  const target = definition.Sheets.find(item => item.SheetId === sheetId);
  const filterId = `${controlId}-filter`;
  definition.FilterGroups.push({ FilterGroupId: controlId, CrossDataset: 'ALL_DATASETS', Status: 'ENABLED', Filters: [{ CategoryFilter: { FilterId: filterId, Column: column(ds, field), Configuration: { FilterListConfiguration: { MatchOperator: 'CONTAINS', NullOption: 'ALL_VALUES', ...(defaultValues.length ? { CategoryValues: defaultValues } : { SelectAllOptions: 'FILTER_ALL_VALUES' }) } } } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{ SheetId: sheetId, Scope: targetIds ? 'SELECTED_VISUALS' : 'ALL_VISUALS', ...(targetIds ? { VisualIds: targetIds } : {}) }] } } });
  target.FilterControls ||= [];
  target.FilterControls.push({ Dropdown: { FilterControlId: `${controlId}-control`, SourceFilterId: filterId, Title: title, Type: type } });
  layoutControls(target);
}
function periodControl(sheetId, sources) {
  const target = definition.Sheets.find(item => item.SheetId === sheetId);
  target.ParameterControls ||= [];
  target.ParameterControls.unshift(
    { DateTimePicker: { ParameterControlId: `${sheetId}-start-control`, SourceParameterName: 'DataInizio', Title: 'Dal (incluso)', DisplayOptions: { DateTimeFormat: 'dd/MM/yyyy' } } },
    { DateTimePicker: { ParameterControlId: `${sheetId}-end-control`, SourceParameterName: 'DataFine', Title: 'Prima del (escluso)', DisplayOptions: { DateTimeFormat: 'dd/MM/yyyy' } } }
  );
  for (const [ds, field, targetIds, calculated = false] of sources) {
    const filterId = `${sheetId}-${ds.replace(/[^a-zA-Z0-9]/g, '-').slice(0, 35)}-${field.replace(/[^a-zA-Z0-9]/g, '-').slice(0, 35)}-period`;
    const visualIds = target.Visuals.filter(item => JSON.stringify(item).includes(`"DataSetIdentifier":"${ds}"`)).map(item => Object.values(item)[0].VisualId);
    const scopedIds = (targetIds || visualIds).filter(item => !comparisonKpis.has(item));
    if (!scopedIds.length) continue;
    definition.FilterGroups.push({ FilterGroupId: filterId, CrossDataset: 'SINGLE_DATASET', Status: 'ENABLED', Filters: [{ TimeRangeFilter: { FilterId: `${filterId}-filter`, Column: calculated ? { DataSetIdentifier: ds, ColumnName: field } : column(ds, field), RangeMinimumValue: { Parameter: 'DataInizio' }, RangeMaximumValue: { Parameter: 'DataFine' }, IncludeMinimum: true, IncludeMaximum: false, TimeGranularity: 'DAY', NullOption: 'NON_NULLS_ONLY' } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{ SheetId: sheetId, Scope: 'SELECTED_VISUALS', VisualIds: scopedIds }] } } });
  }
  layoutControls(target);
}

sheet('az-control-tower', '01 · Direzionale', 'Control Tower', 'Procedimenti, tempi e rischio SLA', [
  kpi('ct-total','Nuovi procedimenti',dataset.ct,'procedimento_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_avvio'),
  kpi('ct-open','Aperti',dataset.ct,'Pratica aperta','SUM','Intervallo scelto · confronto precedente','data_avvio'),
  kpi('ct-risk','A rischio SLA',dataset.ct,'Pratica a rischio','SUM','Intervallo scelto · confronto precedente','data_avvio'),
  kpi('ct-days','Tempo medio netto',dataset.ct,'giorni_netti','AVERAGE','Intervallo scelto · confronto precedente','data_avvio')
], [
  funnel('ct-funnel','Fasi raggiunte dalle pratiche',dataset.events,'Fase ordinata','procedimento_id'),
  heatmap('ct-sla-matrix','Scadenze SLA per tipo e mese',dataset.ct,'tipologia_procedimento','data_scadenza_sla','procedimento_id','DISTINCT_COUNT'),
  line('ct-trend','Avvio delle pratiche nel tempo',dataset.ct,'data_avvio','procedimento_id','DISTINCT_COUNT')
], [[0,21,7,18],[21,15,7,18],[0,36,25,11]], table('ct-detail','Registro dei procedimenti avviati nel periodo',dataset.ct,['numero_procedimento','denominazione_soggetto','tipologia_procedimento','stato_corrente','fase_corrente','data_avvio','data_scadenza_sla']));
categoryFilter('ct-phase-only',dataset.events,'tipo_evento',['Fase'],'az-control-tower',['ct-funnel']);
control('az-control-tower','ct-type',dataset.ct,'tipologia_procedimento','Tipo procedimento');
control('az-control-tower','ct-status',dataset.ct,'stato_corrente','Stato pratica');

sheet('az-strutture','02 · Territorio','Strutture, sedi e titoli','Soggetti, UdO e geografia delle sedi',[
  kpi('st-subjects','Soggetti',dataset.subjects,'soggetto_id','DISTINCT_COUNT','Anagrafiche giuridiche'),
  kpi('st-sites','Sedi',dataset.sites,'sede_id','DISTINCT_COUNT','Sedi operative localizzate'),
  kpi('st-udo','Unità di offerta',dataset.udo,'udo_id','DISTINCT_COUNT','Conteggio distinto tra sedi'),
  kpi('st-titles','Titoli emessi',dataset.titles,'titolo_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','atto_data')
], [
  provinceMap('st-province','Sedi per provincia'),
  pinMap('st-pins','Sedi geolocalizzate · colore per ULSS'),
  pie('st-title-types','Tipologie di titolo',dataset.titles,'titolo_tipo_descrizione','titolo_id','DISTINCT_COUNT'),
  treemap('st-ulss','Distribuzione delle sedi per ULSS',dataset.sites,'ulss_nome','sede_id','DISTINCT_COUNT',true)
], [[0,18,7,20],[18,18,7,20],[0,18,27,16],[18,18,27,16]], table('st-detail','Anagrafica sedi · fotografia corrente',dataset.sites,['sede_id','denominazione','provincia_sigla','comune_denominazione','ulss_nome','sede_stato_descrizione']));
const siteVisuals = ['st-sites', 'st-province', 'st-pins', 'st-ulss', 'st-detail'];
categoryFilter('st-veneto-only', dataset.sites, 'provincia_sigla', ['BL', 'PD', 'RO', 'TV', 'VE', 'VI', 'VR'], 'az-strutture', siteVisuals);
definition.FilterGroups.push({ FilterGroupId: 'st-valid-map-coordinates', CrossDataset: 'SINGLE_DATASET', Status: 'ENABLED', Filters: [{ NumericEqualityFilter: { FilterId: 'st-valid-map-coordinates-filter', Column: { DataSetIdentifier: dataset.sites, ColumnName: 'Coordinate valide' }, MatchOperator: 'EQUALS', NullOption: 'NON_NULLS_ONLY', Value: 1 } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{ SheetId: 'az-strutture', Scope: 'SELECTED_VISUALS', VisualIds: ['st-province','st-pins'] }] } } });
definition.FilterGroups.push({ FilterGroupId: 'st-province-focus', CrossDataset: 'SINGLE_DATASET', Status: 'ENABLED', Filters: [{ NumericEqualityFilter: { FilterId: 'st-province-focus-filter', Column: { DataSetIdentifier: dataset.sites, ColumnName: 'Provincia visibile' }, MatchOperator: 'EQUALS', NullOption: 'NON_NULLS_ONLY', Value: 1 } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{ SheetId: 'az-strutture', Scope: 'SELECTED_VISUALS', VisualIds: siteVisuals }] } } });
const sitesSheet = definition.Sheets.find(item => item.SheetId === 'az-strutture');
sitesSheet.CustomActionDefaults = { highlightOperation: { Trigger: 'DATA_POINT_HOVER' } };
sitesSheet.ParameterControls = [{ Dropdown: { ParameterControlId: 'st-province-parameter-control', SourceParameterName: 'ProvinciaFocus', Title: 'Provincia', Type: 'SINGLE_SELECT', SelectableValues: { Values: ['TUTTE', 'Belluno', 'Padova', 'Rovigo', 'Treviso', 'Venezia', 'Vicenza', 'Verona'] } } }];
layoutControls(sitesSheet);
sitesSheet.ParameterControls.push({ Dropdown: { ParameterControlId: 'st-ulss-parameter-control', SourceParameterName: 'UlssFocus', Title: 'ULSS da evidenziare', Type: 'SINGLE_SELECT', SelectableValues: { Values: ['TUTTE','Az ULSS 1 Dolomiti','Az ULSS 2 Marca trevigiana','Az ULSS 3 Serenissima','Az ULSS 4 Veneto Orientale','Az ULSS 5 Polesana','Az ULSS 6 Euganea','Az ULSS 7 Pedemontana','Az ULSS 8 Berica','Az ULSS 9 Scaligera'] } } });
definition.FilterGroups.push({ FilterGroupId: 'st-ulss-focus', CrossDataset: 'SINGLE_DATASET', Status: 'ENABLED', Filters: [{ NumericEqualityFilter: { FilterId: 'st-ulss-focus-filter', Column: { DataSetIdentifier: dataset.sites, ColumnName: 'ULSS visibile' }, MatchOperator: 'EQUALS', NullOption: 'NON_NULLS_ONLY', Value: 1 } }], ScopeConfiguration: { SelectedSheets: { SheetVisualScopingConfigurations: [{ SheetId: 'az-strutture', Scope: 'SELECTED_VISUALS', VisualIds: siteVisuals.filter(item => item !== 'st-ulss') }] } } });
layoutControls(sitesSheet);

sheet('az-mezzi','03 · Mezzi','Parco mezzi e provvedimenti','Tipologie, anzianità e titoli collegati',[
  kpi('mz-total','Mezzi',dataset.vehicles,'mezzo_id','DISTINCT_COUNT','Anagrafica dei mezzi'),
  kpi('mz-active','Attivi',dataset.vehicles,'Mezzo attivo','SUM','In esercizio nel campione'),
  kpi('mz-km','Km medi rilevati',dataset.vehicles,'km','AVERAGE','Intervallo scelto · confronto precedente','data_km'),
  kpi('mz-titles','Provvedimenti',dataset.vehicleTitles,'titolo_id','DISTINCT_COUNT','Atti storici collegati ai mezzi')
], [
  pie('mz-types','Composizione del parco mezzi',dataset.vehicles,'mezzo_tipologia_descrizione','mezzo_id','DISTINCT_COUNT'),
  box('mz-mileage','Distribuzione chilometrica per tipologia',dataset.vehicles,'mezzo_tipologia_descrizione','km'),
  stackedBar('mz-territory','Stato del parco per tipologia',dataset.vehicles,'mezzo_tipologia_descrizione','mezzo_stato_descrizione','mezzo_id'),
  bar('mz-brand','Mezzi con lettura km per marca',dataset.vehicles,'marca','mezzo_id','DISTINCT_COUNT')
], [[0,13,7,17],[13,23,7,17],[0,18,24,16],[18,18,24,16]], table('mz-detail','Mezzi con lettura km nel periodo',dataset.vehicles,['targa','mezzo_tipologia_descrizione','marca_modello','mezzo_stato_descrizione','data_km','km','ultima_revisione']));
control('az-mezzi','mz-type-filter',dataset.vehicles,'mezzo_tipologia_descrizione','Tipologia mezzo');
control('az-mezzi','mz-status-filter',dataset.vehicles,'mezzo_stato_descrizione','Stato mezzo');

sheet('az-autorizzazione','04 · Autorizzazione','Autorizzazione all’esercizio','Tempi e avanzamento delle istruttorie',[
  kpi('au-total','Nuove autorizzazioni',dataset.ct,'procedimento_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_avvio'),
  kpi('au-open','Aperti',dataset.ct,'Pratica aperta','SUM','Intervallo scelto · confronto precedente','data_avvio'),
  kpi('au-days','Tempo medio netto',dataset.ct,'giorni_netti','AVERAGE','Intervallo scelto · confronto precedente','data_avvio'),
  kpi('au-overdue','Fuori SLA',dataset.ct,'Pratica fuori SLA','SUM','Intervallo scelto · confronto precedente','data_avvio')
], [
  box('au-days-box','Distribuzione dei tempi per fase',dataset.ct,'fase_corrente','giorni_netti'),
  sankey('au-flow','Stato della pratica → fase corrente',dataset.ct,'stato_corrente','fase_corrente','procedimento_id','DISTINCT_COUNT'),
  line('au-trend','Avvio delle autorizzazioni',dataset.ct,'data_avvio','procedimento_id','DISTINCT_COUNT')
], [[0,18,7,18],[18,18,7,18],[0,36,25,11]], table('au-detail','Istruttorie avviate nel periodo',dataset.ct,['numero_procedimento','denominazione_soggetto','fase_corrente','stato_corrente','data_avvio','giorni_netti','data_scadenza_sla']));
categoryFilter('au-type-only',dataset.ct,'tipologia_procedimento',["Autorizzazione all'esercizio"],'az-autorizzazione');
control('az-autorizzazione','au-office',dataset.ct,'ufficio','Ufficio');
control('az-autorizzazione','au-phase',dataset.ct,'fase_corrente','Fase');

sheet('az-accreditamento','05 · Accreditamento','Accreditamento e pareri','Domande, integrazioni e pareri da seguire',[
  kpi('ac-requests','Nuove richieste',dataset.requests,'richiesta_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_presentazione'),
  kpi('ac-renewals','Rinnovi',dataset.requests,'richiesta_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_presentazione'),
  kpi('ac-late','Pareri in ritardo',dataset.requests,'parere_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_presentazione'),
  kpi('ac-integrations','Integrazioni aperte',dataset.requests,'Richiesta con integrazione','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_presentazione')
], [
  sankey('ac-flow','Tipo di richiesta → stato',dataset.requests,'tipo_richiesta','stato_richiesta','richiesta_id','DISTINCT_COUNT'),
  heatmap('ac-pareri','Pareri per ente e periodo',dataset.requests,'parere_ente','parere_data_richiesta','parere_id','DISTINCT_COUNT'),
  line('ac-trend','Presentazione delle richieste',dataset.requests,'data_presentazione','richiesta_id','DISTINCT_COUNT')
], [[0,18,7,18],[18,18,7,18],[0,36,25,11]], table('ac-detail','Richieste presentate nel periodo',dataset.requests,['richiesta_id','tipo_richiesta','stato_richiesta','fase_corrente','data_presentazione','parere_id','parere_ente','parere_stato','data_scadenza_procedimento']));
categoryFilter('ac-renewals-only',dataset.requests,'tipo_richiesta',['Rinnovo'],'az-accreditamento',['ac-renewals']);
categoryFilter('ac-late-only',dataset.requests,'parere_stato',['In ritardo'],'az-accreditamento',['ac-late']);
control('az-accreditamento','ac-request-type',dataset.requests,'tipo_richiesta','Tipo richiesta');
control('az-accreditamento','ac-status',dataset.requests,'stato_richiesta','Stato richiesta');

sheet('az-visite','06 · Visite','Visite e valutazioni','Capacità dei valutatori e rilievi',[
  kpi('vi-total','Visite pianificate',dataset.visits,'visita_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_pianificata'),
  kpi('vi-evaluators','Valutatori',dataset.evaluators,'valutatore_id','DISTINCT_COUNT','Nel piano capacità'),
  kpi('vi-nc','Non conformità',dataset.nc,'nc_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_apertura'),
  kpi('vi-prescriptions','Prescrizioni',dataset.nc,'prescrizione_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente','data_apertura')
], [
  heatmap('vi-calendar','Carico visite per tipologia e mese',dataset.visits,'tipo_visita','data_pianificata','visita_id','DISTINCT_COUNT'),
  radar('vi-capacity','Saturazione per competenza e area',dataset.evaluators,'competenza_prevalente','area_territoriale','saturazione_percentuale'),
  pie('vi-gravity','Gravità delle non conformità',dataset.nc,'gravita','nc_id','DISTINCT_COUNT'),
  box('vi-duration','Durata visite per tipologia',dataset.visits,'tipo_visita','durata_ore')
], [[0,18,7,17],[18,18,7,17],[0,18,24,16],[18,18,24,16]], table('vi-detail','Visite e assegnazioni',dataset.visits,['visita_id','tipo_visita','stato_visita','data_pianificata','assegnazione_id','valutatore_id','esito_visita','durata_ore']));
control('az-visite','vi-type',dataset.visits,'tipo_visita','Tipo visita');
control('az-visite','vi-status',dataset.visits,'stato_visita','Stato visita');

sheet('az-scrivania','07 · La mia scrivania','La mia scrivania','Scadenze e carico del profilo dimostrativo',[
  kpi('wk-all','Attività in scadenza',dataset.events,'scadenza_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente',{ name: 'Data scadenza evento', calculated: true }),
  kpi('wk-overdue','Scadute',dataset.events,'scadenza_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente',{ name: 'Data scadenza evento', calculated: true }),
  kpi('wk-urgent','Urgenti',dataset.events,'scadenza_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente',{ name: 'Data scadenza evento', calculated: true }),
  kpi('wk-done','Completate',dataset.events,'scadenza_id','DISTINCT_COUNT','Intervallo scelto · confronto precedente',{ name: 'Data scadenza evento', calculated: true })
], [
  heatmap('wk-calendar','Calendario di carico: priorità × settimana',dataset.events,'priorita','Data scadenza evento','scadenza_id','DISTINCT_COUNT','WEEK',true),
  bar('wk-types','Attività per tipo',dataset.events,'tipo_azione','scadenza_id','DISTINCT_COUNT'),
  pie('wk-status','Stato delle attività',dataset.events,'stato_azione','scadenza_id','DISTINCT_COUNT')
], [[0,23,7,19],[23,13,7,19],[0,36,26,12]], table('wk-detail','Attività e scadenze',dataset.events,['scadenza_id','descrizione_azione','priorita','stato_azione','Data scadenza evento','responsabile_azione']));
categoryFilter('wk-events-only',dataset.events,'tipo_evento',['Scadenza'],'az-scrivania');
categoryFilter('wk-overdue-only',dataset.events,'stato_azione',['Scaduta'],'az-scrivania',['wk-overdue']);
categoryFilter('wk-urgent-only',dataset.events,'flag_urgente',['true'],'az-scrivania',['wk-urgent']);
categoryFilter('wk-done-only',dataset.events,'stato_azione',['Completata'],'az-scrivania',['wk-done']);
control('az-scrivania','wk-owner',dataset.events,'responsabile_azione','Profilo', { type: 'SINGLE_SELECT', defaultValues: ['Responsabile procedimento A'] });
control('az-scrivania','wk-priority',dataset.events,'priorita','Priorità');

// Un unico intervallo selezionato governa tutte le viste con eventi datati.
// Le anagrafiche statiche rimangono stock correnti: senza storicizzazione non si
// possono ricostruire correttamente sedi o mezzi esistenti negli anni precedenti.
periodControl('az-control-tower', [
  [dataset.ct,'data_avvio',['ct-trend','ct-detail']],
  [dataset.ct,'data_scadenza_sla',['ct-sla-matrix']],
  [dataset.events,'data_ingresso_fase',['ct-funnel']]
]);
periodControl('az-strutture', [[dataset.titles,'atto_data',['st-titles','st-title-types']]]);
periodControl('az-mezzi', [[dataset.vehicles,'data_km',['mz-km','mz-mileage','mz-brand','mz-detail']]]);
periodControl('az-autorizzazione', [[dataset.ct,'data_avvio']]);
periodControl('az-accreditamento', [
  [dataset.requests,'data_presentazione',['ac-flow','ac-trend','ac-detail']],
  [dataset.requests,'parere_data_richiesta',['ac-pareri']]
]);
periodControl('az-visite', [
  [dataset.visits,'data_pianificata'], [dataset.evaluators,'periodo_riferimento',['vi-evaluators','vi-capacity']],
  [dataset.nc,'data_apertura',['vi-nc','vi-prescriptions','vi-gravity']]
]);
periodControl('az-scrivania', [[dataset.events,'Data scadenza evento',null,true]]);

const visualIds = definition.Sheets.flatMap(sheet => sheet.Visuals.map(item => Object.values(item)[0].VisualId));
if (new Set(visualIds).size !== visualIds.length) throw new Error('VisualId duplicati');
const bad = snapshot.datasets.filter(item => item.ingestionStatus !== 'COMPLETED' || item.ingestedRows !== item.expectedRows || item.missing?.length);
if (bad.length) throw new Error(`Dataset non verificati: ${bad.map(item => item.name).join(', ')}`);
function write(filename, payload) {
  const json = JSON.stringify(payload, null, 2).replace(/[^\x00-\x7F]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4,'0')}`);
  fs.writeFileSync(path.join(here, filename), json + '\n');
}
write('compact-analysis-definition.generated.json', definition);
write('create-compact-analysis.request.json', { AwsAccountId: snapshot.account, AnalysisId: analysisId, Name: 'AZ | BI compatti 2026', Definition: definition, ThemeArn: themeArn, Permissions: [{ Principal: config.userArn, Actions: analysisOwnerActions }] });
write('create-compact-dashboard.request.json', { AwsAccountId: snapshot.account, DashboardId: dashboardId, Name: 'AZ | Governance BI - viste compatte', Definition: definition, ThemeArn: themeArn, Permissions: [{ Principal: config.userArn, Actions: dashboardOwnerActions }] });
write('update-compact-analysis.request.json', { AwsAccountId: snapshot.account, AnalysisId: analysisId, Name: 'AZ | BI compatti 2026', Definition: definition, ThemeArn: themeArn });
write('update-compact-dashboard.request.json', { AwsAccountId: snapshot.account, DashboardId: dashboardId, Name: 'AZ | Governance BI - viste compatte', Definition: definition, ThemeArn: themeArn });
write('update-theme.request.json', { AwsAccountId: snapshot.account, ThemeId: 'az-governance-bi-theme', Name: 'Azienda Zero | Governance BI', BaseThemeId: 'CLASSIC', Configuration: quicksightTheme });
console.log(`${snapshot.datasets.length} dataset, ${definition.Sheets.length} fogli, ${visualIds.length} visual, ${definition.FilterGroups.length} filtri`);
