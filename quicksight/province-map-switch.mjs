// Sostituisce solo il foglio territoriale: province colorate all'apertura,
// punti della provincia selezionata nello stesso riquadro, mappa ULSS invariata.
// Senza --publish prepara le richieste e verifica la struttura in sola lettura.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(here, '..', 'config.local.json'), 'utf8'));
const cli = config.awsCliPath || process.env.AWS_CLI_PATH || 'aws';
const account = config.accountId;
const analysisId = config.compactAnalysisId;
const dashboardId = config.compactDashboardId;
const region = config.region || 'eu-central-1';
const profile = config.awsProfile;
const publish = process.argv.includes('--publish');
const execFileAsync = promisify(execFile);

assert(account && analysisId && dashboardId && profile, 'Configurazione QuickSight incompleta');

async function aws(operation, args = []) {
  try {
    const { stdout } = await execFileAsync(cli, ['quicksight', operation, ...args,
      '--region', region, '--profile', profile, '--output', 'json'], {
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PYTHONUTF8: '1', AWS_PAGER: '' }
    });
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${operation}: ${String(error.stderr || error.message).trim()}`, { cause: error });
  }
}

function save(name, value) {
  const file = path.join(here, name);
  const ascii = JSON.stringify(value, null, 2).replace(/[^\x00-\x7F]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
  fs.writeFileSync(file, `${ascii}\n`);
  return `file://${file}`;
}

const clone = value => structuredClone(value);
const text = value => ({ Visibility: 'VISIBLE', FormatText: { PlainText: value } });
function isPatched(definition, prefix = '') {
  const sheet = definition.Sheets.find(item => item.SheetId === `${prefix}az-strutture`);
  return Boolean(sheet?.Layouts?.[0]?.Configuration?.FreeFormLayout &&
    sheet.Visuals.some(item => item.FilledMapVisual?.VisualId === `${prefix}st-province`) &&
    sheet.Visuals.some(item => item.GeospatialMapVisual?.VisualId === `${prefix}st-province-sites`));
}

function patch(definition, prefix = '') {
  const before = clone(definition);
  const sheetId = `${prefix}az-strutture`;
  const provinceId = `${prefix}st-province`;
  const pointsId = `${prefix}st-province-sites`;
  const ulssId = `${prefix}st-pins`;
  const sheet = definition.Sheets.find(item => item.SheetId === sheetId);
  assert(sheet, `Foglio ${sheetId} non trovato`);
  const oldIndex = sheet.Visuals.findIndex(item => item.GeospatialMapVisual?.VisualId === provinceId);
  assert(oldIndex >= 0, `Mappa provinciale ${provinceId} non trovata o già modificata`);
  assert(!sheet.Visuals.some(item => Object.values(item)[0].VisualId === pointsId), 'Visual dei punti già presente');
  const oldMap = sheet.Visuals[oldIndex].GeospatialMapVisual;
  const rightBefore = clone(sheet.Visuals.find(item => item.GeospatialMapVisual?.VisualId === ulssId));
  assert(rightBefore, 'Mappa ULSS non trovata');
  const wells = oldMap.ChartConfiguration?.FieldWells?.GeospatialMapAggregatedFieldWells;
  const [provinceFieldType, provinceField] = Object.entries(wells?.Colors?.[0] || {})[0] || [];
  const siteMeasure = wells?.Values?.[0]?.NumericalMeasureField;
  assert(provinceFieldType === 'CategoricalDimensionField' &&
    provinceField?.Column?.ColumnName === 'provincia_mappa', 'Campo provincia inatteso');
  assert(siteMeasure?.Column?.ColumnName === 'sede_id', 'Misura sedi inattesa');
  assert(wells.Geospatial?.length === 2, 'Coordinate della mappa attuale inattese');
  assert(oldMap.Actions?.some(action => action.Trigger === 'DATA_POINT_CLICK'), 'Azione al clic provinciale mancante');

  const province = {
    VisualId: provinceId,
    Title: text('Sedi per provincia'),
    Subtitle: text('Colore più intenso = più sedi · seleziona una provincia per vedere le sedi'),
    GeocodingPreferences: ['Belluno', 'Padova', 'Rovigo', 'Treviso', 'Venezia', 'Vicenza', 'Verona'].map(name => ({
      RequestKey: { County: name },
      Preference: { GeocoderHierarchy: { Country: 'Italy', State: 'Veneto', County: name } }
    })),
    Actions: clone(oldMap.Actions),
    ChartConfiguration: {
      FieldWells: { FilledMapAggregatedFieldWells: {
        Geospatial: [{ CategoricalDimensionField: clone(provinceField) }],
        Values: [{ NumericalMeasureField: {
          ...clone(siteMeasure),
          AggregationFunction: { SimpleNumericalAggregation: 'DISTINCT_COUNT' }
        } }]
      } },
      MapStyleOptions: { BaseMapStyle: 'LIGHT_GRAY' },
      WindowOptions: { MapZoomMode: 'AUTO' },
      Legend: { Position: 'BOTTOM', Visibility: 'VISIBLE', Height: '60px',
        Title: { Visibility: 'VISIBLE', CustomLabel: 'Numero di sedi' } }
    }
  };
  // La mappa dei punti conserva coordinate e tooltip già verificati. Il filtro
  // ProvinciaFocus la restringe alla provincia selezionata.
  const points = JSON.parse(JSON.stringify(oldMap).replaceAll(`${provinceId}-`, `${pointsId}-`));
  points.VisualId = pointsId;
  points.Title = text('Sedi nella provincia selezionata');
  points.Subtitle = text('Passa su un punto per leggere il nome della sede · Provincia: usa il filtro in alto per tornare alla mappa');
  delete points.Actions;
  points.ChartConfiguration.Legend = { Visibility: 'HIDDEN' };

  sheet.Visuals.splice(oldIndex, 1, { FilledMapVisual: province }, { GeospatialMapVisual: points });

  // Le stesse restrizioni già previste per la mappa sinistra si applicano
  // anche alla vista dei punti che la sostituisce dopo il clic.
  for (const group of definition.FilterGroups || []) {
    for (const scope of group.ScopeConfiguration?.SelectedSheets?.SheetVisualScopingConfigurations || []) {
      if (scope.SheetId === sheetId && scope.VisualIds?.includes(provinceId)) {
        scope.VisualIds.push(pointsId);
      }
    }
  }

  const grid = sheet.Layouts?.[0]?.Configuration?.GridLayout;
  assert(grid?.Elements?.length === before.Sheets.find(item => item.SheetId === sheetId).Visuals.length + 1,
    'Elementi della griglia inattesi');
  const provinceElement = grid.Elements.find(item => item.ElementId === provinceId);
  assert(provinceElement?.ColumnSpan === 18 && provinceElement?.RowSpan === 20,
    'Posizione della mappa provinciale inattesa');
  const canvasWidth = 1280;
  const columnWidth = canvasWidth / 36;
  const rowHeight = 30;
  const toFreeForm = item => {
    const { ColumnIndex, ColumnSpan, RowIndex, RowSpan, ...style } = item;
    assert([ColumnIndex, ColumnSpan, RowIndex, RowSpan].every(Number.isInteger),
      `Coordinate mancanti per ${item.ElementId}`);
    return {
      ...style,
      XAxisLocation: `${Math.round(ColumnIndex * columnWidth) + 6}px`,
      YAxisLocation: `${RowIndex * rowHeight - (RowIndex >= 10 ? 60 : 0) + 6}px`,
      Width: `${Math.round(ColumnSpan * columnWidth) - 12}px`,
      Height: `${RowSpan * rowHeight - 12}px`
    };
  };
  const elements = grid.Elements.map(toFreeForm);
  const kpiIds = new Set(['st-subjects', 'st-sites', 'st-udo', 'st-titles'].map(id => `${prefix}${id}`));
  for (const element of elements) {
    if (kpiIds.has(element.ElementId)) element.Height = '180px';
    else if (parseInt(element.YAxisLocation, 10) >= 246) {
      element.YAxisLocation = `${parseInt(element.YAxisLocation, 10) + 42}px`;
    }
  }
  for (const item of sheet.Visuals) {
    if (!kpiIds.has(item.KPIVisual?.VisualId)) continue;
    const configuration = item.KPIVisual.ChartConfiguration;
    configuration.Interactions = { ...configuration.Interactions,
      VisualMenuOption: { AvailabilityStatus: 'DISABLED' } };
  }
  const areaElement = elements.find(item => item.ElementId === provinceId);
  const pointElement = { ...clone(areaElement), ElementId: pointsId };
  const selected = "${ProvinciaFocus}<>'TUTTE'";
  areaElement.Visibility = 'VISIBLE';
  areaElement.RenderingRules = [{ Expression: selected,
    ConfigurationOverrides: { Visibility: 'HIDDEN' } }];
  pointElement.Visibility = 'HIDDEN';
  pointElement.RenderingRules = [{ Expression: selected,
    ConfigurationOverrides: { Visibility: 'VISIBLE' } }];
  elements.splice(elements.indexOf(areaElement) + 1, 0, pointElement);
  sheet.Layouts = [{ Configuration: { FreeFormLayout: {
    Elements: elements,
    CanvasSizeOptions: { ScreenCanvasSizeOptions: { OptimizedViewPortWidth: `${canvasWidth}px` } }
  } } }];

  assert.deepEqual(sheet.Visuals.find(item => item.GeospatialMapVisual?.VisualId === ulssId), rightBefore,
    'La mappa ULSS è stata modificata');
  assert.deepEqual(definition.Sheets.filter(item => item.SheetId !== sheetId),
    before.Sheets.filter(item => item.SheetId !== sheetId), 'Un altro cruscotto è stato modificato');
  assert.equal(sheet.Layouts[0].Configuration.FreeFormLayout.Elements.length, sheet.Visuals.length + sheet.TextBoxes.length,
    'Elementi visual e layout non allineati');
  return definition;
}

async function waitForAnalysis() {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-analysis', ['--aws-account-id', account, '--analysis-id', analysisId]);
    const status = result.Analysis.Status;
    if (status === 'UPDATE_SUCCESSFUL' || status === 'CREATION_SUCCESSFUL') return;
    if (status?.endsWith('FAILED')) throw new Error(`Analisi: ${status} ${JSON.stringify(result.Analysis.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('Analisi: tempo di attesa esaurito');
}

async function waitForDashboard(version) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId,
      '--version-number', String(version)]);
    const state = result.Dashboard.Version.Status;
    if (state === 'UPDATE_SUCCESSFUL' || state === 'CREATION_SUCCESSFUL') return;
    if (state?.endsWith('FAILED')) throw new Error(`Dashboard v${version}: ${state} ${JSON.stringify(result.Dashboard.Version.Errors || [])}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error(`Dashboard v${version}: tempo di attesa esaurito`);
}

const [analysis, dashboardInfo] = await Promise.all([
  aws('describe-analysis-definition', ['--aws-account-id', account, '--analysis-id', analysisId]),
  aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId])
]);
const publishedVersion = dashboardInfo.Dashboard.Version.VersionNumber;
const dashboard = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(publishedVersion)]);
assert(analysis.Definition && dashboard.Definition, 'Definizione di analisi o dashboard mancante');
const dashboardPrefix = `${dashboardId}_`;
const analysisAlready = isPatched(analysis.Definition);
const dashboardAlready = isPatched(dashboard.Definition, dashboardPrefix);
const analysisPatched = analysisAlready ? clone(analysis.Definition) : patch(clone(analysis.Definition));
const dashboardPatched = dashboardAlready ? clone(dashboard.Definition) : patch(clone(dashboard.Definition), dashboardPrefix);
console.log(`Anteprima: analisi ${analysisId}; dashboard pubblicata v${publishedVersion}.`);
console.log('Solo il foglio 02 passa a free-form; mappa ULSS e altri cinque fogli invariati.');
if (analysisAlready && dashboardAlready) {
  console.log('Mappe provinciali e regole condizionali già presenti nell’analisi e nella dashboard.');
  process.exit(0);
}
const analysisRequest = save('province-map-analysis.request.json', {
  AwsAccountId: account, AnalysisId: analysisId, Name: analysis.Name,
  Definition: analysisPatched, ThemeArn: analysis.ThemeArn
});
const dashboardRequest = save('province-map-dashboard.request.json', {
  AwsAccountId: account, DashboardId: dashboardId, Name: dashboardInfo.Dashboard.Name,
  Definition: dashboardPatched, ThemeArn: dashboardInfo.Dashboard.Version.ThemeArn,
  VersionDescription: 'Province per intensità e sedi su selezione'
});
if (!publish) {
  console.log('Richieste preparate. Usa --publish per aggiornare analisi e dashboard.');
  process.exit(0);
}

save('province-map-before.snapshot.json', { capturedAt: new Date().toISOString(),
  publishedVersion, analysis, dashboard });
if (!analysisAlready) {
  await aws('update-analysis', ['--cli-input-json', analysisRequest]);
  await waitForAnalysis();
}
const updatedAnalysis = await aws('describe-analysis-definition', ['--aws-account-id', account,
  '--analysis-id', analysisId]);
assert(updatedAnalysis.Definition.Sheets.find(item => item.SheetId === 'az-strutture')?.Layouts[0]?.Configuration?.FreeFormLayout,
  'La conversione del foglio non risulta nell’analisi');
console.log('Analisi aggiornata: mappa provinciale e punti condizionali presenti.');

if (dashboardAlready) {
  console.log(`Dashboard v${publishedVersion}: mappa già pubblicata.`);
  process.exit(0);
}

const latest = await aws('describe-dashboard', ['--aws-account-id', account, '--dashboard-id', dashboardId]);
assert.equal(latest.Dashboard.Version.VersionNumber, publishedVersion,
  'La dashboard è cambiata durante l’operazione: non aggiorno la versione pubblicata');
const result = await aws('update-dashboard', ['--cli-input-json', dashboardRequest]);
const candidateVersion = Number(result.VersionArn?.split('/').pop());
assert(Number.isInteger(candidateVersion), 'Versione candidata della dashboard non restituita');
await waitForDashboard(candidateVersion);
const candidate = await aws('describe-dashboard-definition', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(candidateVersion)]);
const candidateSheet = candidate.Definition.Sheets.find(item => item.SheetId === `${dashboardId}_az-strutture`);
assert(candidateSheet?.Layouts[0]?.Configuration?.FreeFormLayout, 'La versione candidata non usa free-form');
assert(candidateSheet.Visuals.some(item => item.FilledMapVisual?.VisualId === `${dashboardId}_st-province`),
  'Mappa ad aree assente nella versione candidata');
assert(candidateSheet.Visuals.some(item => item.GeospatialMapVisual?.VisualId === `${dashboardId}_st-province-sites`),
  'Mappa delle sedi assente nella versione candidata');
await aws('update-dashboard-published-version', ['--aws-account-id', account,
  '--dashboard-id', dashboardId, '--version-number', String(candidateVersion)]);
console.log(`Dashboard QuickSight v${candidateVersion} pubblicata.`);
