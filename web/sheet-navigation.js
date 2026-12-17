const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export function dashboardSheetId(dashboardId, sheetId) {
  if (!dashboardId || !sheetId) throw new Error('Dashboard o foglio QuickSight non configurato.');
  return `${dashboardId}_${sheetId}`;
}

const matchesSheet = (selected, sheetId, dashboardId) =>
  selected === sheetId || selected === dashboardSheetId(dashboardId, sheetId);

export async function selectDashboardSheet(experience, sheetId, { dashboardId, attempts = 4, delayMs = 250 } = {}) {
  if (!sheetId) throw new Error('Foglio QuickSight non configurato.');
  let selected = await experience.getSelectedSheetId();
  if (matchesSheet(selected, sheetId, dashboardId)) return;

  const fullId = dashboardSheetId(dashboardId, sheetId);
  const sheets = experience.getSheets ? await experience.getSheets().catch(() => []) : [];
  const availableIds = Array.isArray(sheets) ? sheets.map(sheet => sheet.SheetId).filter(Boolean) : [];
  const target = availableIds.find(id => id === fullId)
    || availableIds.find(id => id.endsWith(`_${sheetId}`))
    || availableIds.find(id => id === sheetId)
    || (selected && !selected.startsWith(`${dashboardId}_`) ? sheetId : fullId);

  const result = await experience.setSelectedSheetId(target);
  if (String(result?.status || '').toUpperCase() === 'ERROR') {
    throw new Error(result?.message?.errorCode || result?.errorCode || 'QuickSight ha rifiutato il cambio di foglio.');
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    selected = await experience.getSelectedSheetId();
    if (matchesSheet(selected, sheetId, dashboardId)) return;
    if (attempt + 1 < attempts) await pause(delayMs);
  }
  throw new Error(`QuickSight è rimasto sul foglio ${selected || 'iniziale'}.`);
}
