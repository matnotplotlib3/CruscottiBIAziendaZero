import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const accountId = config.accountId;
const analysisId = config.compactAnalysisId;
const dashboardId = config.compactDashboardId;
const phaseExpression = "ifelse({ordine_fase}=1,'Protocollo',{ordine_fase}=2,'Verifica formale',{ordine_fase}=3,'Istruttoria',{ordine_fase}=4,'Integrazioni',{ordine_fase}=5,'Valutazione',{ordine_fase}=6,'Pianif. visita',{ordine_fase}=7,'Visita','Parere')";

function read(filename) {
  return JSON.parse(fs.readFileSync(path.join(here, filename), 'utf8').replace(/^\uFEFF/, ''));
}

function write(filename, payload) {
  const json = JSON.stringify(payload, null, 2).replace(/[^\x00-\x7F]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(path.join(here, filename), `${json}\n`);
}

function fixText(value) {
  if (typeof value === 'string') {
    // Ripara le etichette già pubblicate con doppia codifica UTF-8.
    return value.replaceAll('\u00C2\u00B7', '\u00B7').replaceAll('\u00C3\u00A0', '\u00E0').replaceAll('\u00C3\u00B9', '\u00F9');
  }
  if (Array.isArray(value)) return value.map(fixText);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fixText(item)]));
  }
  return value;
}

function patchDefinition(original) {
  const definition = fixText(original);
  const phase = definition.CalculatedFields.find(field => field.Name === 'Fase ordinata');
  const funnel = definition.Sheets.flatMap(sheet => sheet.Visuals).find(visual => visual.FunnelChartVisual?.VisualId === 'ct-funnel')?.FunnelChartVisual;
  const radar = definition.Sheets.flatMap(sheet => sheet.Visuals).find(visual => visual.RadarChartVisual?.VisualId === 'vi-capacity')?.RadarChartVisual;
  if (!phase || !funnel || !radar || definition.Sheets.length !== 6) throw new Error('Definizione QuickSight inattesa');
  phase.Expression = phaseExpression;
  funnel.ChartConfiguration.DataLabelOptions.LabelFontConfiguration.FontSize = { Absolute: '11px' };
  radar.ChartConfiguration.CategoryAxis ??= {};
  radar.ChartConfiguration.CategoryAxis.TickLabelOptions = { LabelOptions: { Visibility: 'HIDDEN' } };
  radar.ChartConfiguration.CategoryLabelOptions = { Visibility: 'VISIBLE' };
  return definition;
}

const analysis = read('before-funnel-radar-analysis-definition.json');
const dashboard = read('before-funnel-radar-dashboard-definition.json');
if (analysis.Status !== 200 || dashboard.Status !== 200) throw new Error('Snapshot QuickSight non valido');
const analysisDefinition = patchDefinition(analysis.Definition);
const dashboardDefinition = patchDefinition(dashboard.Definition);
write('update-funnel-radar-analysis.request.json', {
  AwsAccountId: accountId,
  AnalysisId: analysisId,
  Name: analysis.Name,
  Definition: analysisDefinition,
  ThemeArn: analysis.ThemeArn
});
write('update-funnel-radar-dashboard.request.json', {
  AwsAccountId: accountId,
  DashboardId: dashboardId,
  Name: dashboard.Name,
  Definition: dashboardDefinition,
  ThemeArn: dashboard.ThemeArn
});
console.log(`Preparati analisi e dashboard con ${analysisDefinition.Sheets.length} fogli; funnel e radar aggiornati.`);
