import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(fs.readFileSync(path.join(here, file), 'utf8').replace(/^\uFEFF/, ''));
const write = (file, value) => fs.writeFileSync(path.join(here, file),
  JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');

const config = read('../config.local.json');
const snapshot = read(process.argv[2] || 'corrections-analysis.snapshot.json');
if (snapshot.Status !== 200 || snapshot.Definition.Sheets.length !== 6) throw new Error('Analisi inattesa');
const definition = structuredClone(snapshot.Definition);
const visual = id => {
  for (const sheet of definition.Sheets) for (const item of sheet.Visuals) {
    const [type, value] = Object.entries(item)[0];
    if (value.VisualId === id) return { sheet, type, value };
  }
  throw new Error(`Visual non trovato: ${id}`);
};

// La stringa dd è il giorno della settimana nei controlli QuickSight.
for (const sheet of definition.Sheets) for (const item of sheet.ParameterControls || []) {
  const control = item.DateTimePicker;
  if (control) control.DisplayOptions.DateTimeFormat = 'DD/MM/YYYY';
}

// I nomi interni dei campi calcolati compaiono anche nelle schede KPI.
// Manteniamo nomi univoci senza codici di foglio o prefissi numerici.
const titles = {
  'ct-total': 'Nuovi procedimenti', 'ct-open': 'Procedimenti aperti',
  'ct-risk': 'Procedimenti a rischio SLA', 'ct-days': 'Tempo medio netto dei procedimenti',
  'st-titles': 'Titoli emessi', 'mz-km': 'Chilometri medi rilevati',
  'au-total': 'Nuove autorizzazioni', 'au-open': 'Autorizzazioni aperte',
  'au-days': 'Tempo medio netto delle autorizzazioni', 'au-overdue': 'Autorizzazioni fuori SLA',
  'ac-requests': 'Nuove richieste di accreditamento', 'ac-renewals': 'Rinnovi richiesti',
  'ac-late': 'Pareri in ritardo', 'ac-integrations': 'Richieste con integrazioni aperte',
  'vi-total': 'Visite pianificate', 'vi-nc': 'Non conformità rilevate',
  'vi-prescriptions': 'Prescrizioni rilevate'
};
const names = new Map();
const comparisonSubtitle = 'Variazione % vs periodo precedente di pari durata · <<$DataInizio>>–<<$DataFine>>';
for (const [id, label] of Object.entries(titles)) {
  const { value: v } = visual(id);
  const wells = v.ChartConfiguration.FieldWells;
  if (!wells.TargetValues?.length) throw new Error(`KPI senza confronto: ${id}`);
  const current = Object.values(wells.Values[0])[0].Column.ColumnName;
  const previous = Object.values(wells.TargetValues[0])[0].Column.ColumnName;
  names.set(current, `${label} - periodo selezionato`);
  names.set(previous, `${label} - periodo precedente`);
  v.Title.FormatText.PlainText = label;
  v.Subtitle = { Visibility: 'VISIBLE', FormatText: { PlainText: comparisonSubtitle } };
}
if (new Set(names.values()).size !== names.size) throw new Error('Nomi KPI non univoci');
function rename(node) {
  if (!node || typeof node !== 'object') return;
  if (node.ColumnName && names.has(node.ColumnName)) node.ColumnName = names.get(node.ColumnName);
  for (const child of Object.values(node)) rename(child);
}
for (const field of definition.CalculatedFields) if (names.has(field.Name)) field.Name = names.get(field.Name);
rename(definition);

// Il tooltip del grafico al 100% mostra esplicitamente il conteggio che alimenta
// ogni segmento, oltre alla quota indicata dall'asse del grafico.
{
  const v = visual('mz-territory').value;
  const c = v.ChartConfiguration;
  const wells = c.FieldWells.BarChartAggregatedFieldWells;
  const id = item => Object.values(item)[0].FieldId;
  c.Tooltip = {
    TooltipVisibility: 'VISIBLE', SelectedTooltipType: 'DETAILED',
    FieldBasedTooltip: {
      AggregationVisibility: 'HIDDEN', TooltipTitleType: 'NONE',
      TooltipFields: [
        { FieldTooltipItem: { FieldId: id(wells.Category[0]), Label: 'Tipologia di mezzo', Visibility: 'VISIBLE' } },
        { FieldTooltipItem: { FieldId: id(wells.Colors[0]), Label: 'Stato', Visibility: 'VISIBLE' } },
        { FieldTooltipItem: { FieldId: id(wells.Values[0]), Label: 'Numero mezzi (valore assoluto)', Visibility: 'VISIBLE' } }
      ]
    }
  };
  v.Subtitle.FormatText.PlainText = 'Quota percentuale nel grafico · numero assoluto al passaggio del mouse';
}

// Gruppo/colore del boxplot: colori stabili e legenda al posto dei tick fitti.
const boxColors = {
  'mz-mileage': {
    'Ambulanza': '#0077B6', 'Automedica': '#00B4D8',
    'Mezzo speciale': '#4E9A91', 'Unità mobile': '#9B72B8'
  },
  'au-days-box': {
    'Verifica formale': '#0077B6', 'Istruttoria documentale': '#00B4D8',
    'Richiesta integrazioni': '#4E9A91', 'Valutazione tecnica': '#9273AD',
    'Programmazione visita': '#D49A57', 'Visita eseguita': '#C77585',
    'Parere conclusivo': '#407B9D', 'Provvedimento': '#65A894'
  },
  'vi-duration': {
    'Ordinaria': '#0077B6', 'Straordinaria': '#00B4D8',
    'Rinnovo': '#4E9A91', 'Follow-up': '#9273AD',
    'Verifica prescrizioni': '#D49A57'
  }
};
for (const [id, palette] of Object.entries(boxColors)) {
  const { sheet, value: v } = visual(id);
  const c = v.ChartConfiguration;
  const group = Object.values(c.FieldWells.BoxPlotAggregatedFieldWells.GroupBy[0])[0];
  c.VisualPalette = {
    ColorMap: Object.entries(palette).map(([FieldValue, Color]) => ({
      Element: { FieldId: group.FieldId, FieldValue }, Color
    }))
  };
  // Con una sola misura QuickSight scarta la legenda nativa del boxplot.
  // Il riquadro di testo è comunque un componente QuickSight modificabile.
  delete c.Legend;
  c.CategoryAxis = {
    ...c.CategoryAxis,
    TickLabelOptions: { LabelOptions: { Visibility: 'HIDDEN' } }
  };
  c.CategoryLabelOptions = { ...c.CategoryLabelOptions, Visibility: 'HIDDEN' };
  const legendId = `${id}-legend`;
  const entries = Object.entries(palette).map(([label, color]) =>
    `<inline font-size="12px" color="${color}">●</inline> <inline font-size="11px" color="#25485D">${label}</inline>`);
  const rows = [];
  for (let i = 0; i < entries.length; i += 4) rows.push(entries.slice(i, i + 4).join('　'));
  const heading = id === 'au-days-box' ? 'Fasi' : 'Tipologie';
  sheet.TextBoxes.push({ SheetTextBoxId: legendId,
    Content: `<text-box><inline font-size="11px" color="#25485D"><b>${heading}</b></inline><br/>${rows.join('<br/>')}</text-box>` });
  const elements = sheet.Layouts[0].Configuration.GridLayout.Elements;
  const box = elements.find(e => e.ElementId === id);
  if (!box || box.RowSpan < 6) throw new Error(`Layout boxplot inatteso: ${id}`);
  const legendRows = id === 'au-days-box' ? 4 : 3;
  const originalSpan = box.RowSpan;
  box.RowSpan -= legendRows;
  elements.push({ ElementId: legendId, ElementType: 'TEXT_BOX',
    ColumnIndex: box.ColumnIndex, ColumnSpan: box.ColumnSpan,
    RowIndex: box.RowIndex + box.RowSpan, RowSpan: legendRows });
  if (box.RowSpan + legendRows !== originalSpan) throw new Error('Altezza boxplot alterata');
}

// L'asse x ha già una descrizione nel titolo: eliminiamo "Mese (mese)".
visual('st-title-types').value.ChartConfiguration.CategoryLabelOptions.Visibility = 'HIDDEN';

// Con sfondi chiari il testo scuro resta leggibile anche dove QuickSight non
// applica il colore richiesto ai data label del treemap.
{
  const c = visual('st-ulss').value.ChartConfiguration;
  c.ColorScale.Colors = ['#E7F5F6', '#C9E9EA', '#9DD5DE'].map(Color => ({ Color }));
  c.DataLabels.LabelColor = '#153A52';
}

write('corrections-analysis-update.request.json', {
  AwsAccountId: config.accountId, AnalysisId: config.compactAnalysisId,
  Name: snapshot.Name, Definition: definition, ThemeArn: snapshot.ThemeArn
});
console.log(`Pronta analisi: ${definition.Sheets.length} fogli, ${names.size} nomi KPI, ${Object.keys(boxColors).length} boxplot.`);
