const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export async function selectDashboardSheet(experience, sheetId, { attempts = 4, delayMs = 250 } = {}) {
  if (!sheetId) throw new Error('Foglio QuickSight non configurato.');
  let selected = await experience.getSelectedSheetId();
  if (selected === sheetId) return;

  const result = await experience.setSelectedSheetId(sheetId);
  if (String(result?.status || '').toUpperCase() === 'ERROR') {
    throw new Error(result?.message?.errorCode || result?.errorCode || 'QuickSight ha rifiutato il cambio di foglio.');
  }
  for (let attempt = 0; attempt < attempts; attempt++) {
    selected = await experience.getSelectedSheetId();
    if (selected === sheetId) return;
    if (attempt + 1 < attempts) await pause(delayMs);
  }
  throw new Error(`QuickSight è rimasto sul foglio ${selected || 'iniziale'}.`);
}
