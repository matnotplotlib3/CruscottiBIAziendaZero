import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardSheetId, selectDashboardSheet } from '../web/sheet-navigation.js';

const dashboardId = 'az-governance-bi-compact';

test('usa gli ID dei fogli come restituiti dal dashboard incorporato', () => {
  assert.equal(dashboardSheetId(dashboardId, 'az-visite'), 'az-governance-bi-compact_az-visite');
});

test('mantiene il foglio già selezionato', async () => {
  let calls = 0;
  const experience = {
    getSelectedSheetId: async () => 'az-governance-bi-compact_az-strutture',
    setSelectedSheetId: async () => { calls++; }
  };
  await selectDashboardSheet(experience, 'az-strutture', { dashboardId, delayMs: 0 });
  assert.equal(calls, 0);
});

test('verifica che QuickSight abbia cambiato foglio', async () => {
  let selected = 'az-governance-bi-compact_az-control-tower';
  const experience = {
    getSelectedSheetId: async () => selected,
    getSheets: async () => [
      { SheetId: 'az-governance-bi-compact_az-control-tower' },
      { SheetId: 'az-governance-bi-compact_az-visite' }
    ],
    setSelectedSheetId: async sheetId => { selected = sheetId; return { status: 'SUCCESS' }; }
  };
  await selectDashboardSheet(experience, 'az-visite', { dashboardId, delayMs: 0 });
  assert.equal(selected, 'az-governance-bi-compact_az-visite');
});

test('cambia foglio nelle nuove dashboard che mantengono gli ID senza prefisso', async () => {
  let selected = 'az-control-tower';
  const experience = {
    getSelectedSheetId: async () => selected,
    setSelectedSheetId: async sheetId => { selected = sheetId; return { status: 'SUCCESS' }; }
  };
  await selectDashboardSheet(experience, 'az-control-tower-detail-registro',
    { dashboardId: 'az-bi-control-tower', delayMs: 0 });
  assert.equal(selected, 'az-control-tower-detail-registro');
});

test('rileva una risposta di errore che il client SDK non lancia', async () => {
  const experience = {
    getSelectedSheetId: async () => 'az-governance-bi-compact_az-control-tower',
    setSelectedSheetId: async () => ({ status: 'ERROR', errorCode: 'SwitchRejected' })
  };
  await assert.rejects(selectDashboardSheet(experience, 'az-mezzi', { dashboardId, delayMs: 0 }), /SwitchRejected/);
});

test('rileva il foglio iniziale rimasto visibile', async () => {
  const experience = {
    getSelectedSheetId: async () => 'az-governance-bi-compact_az-control-tower',
    setSelectedSheetId: async () => ({ status: 'SUCCESS' })
  };
  await assert.rejects(selectDashboardSheet(experience, 'az-autorizzazione', { dashboardId, attempts: 2, delayMs: 0 }), /rimasto sul foglio/);
});
