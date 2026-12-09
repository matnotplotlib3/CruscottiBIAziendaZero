import test from 'node:test';
import assert from 'node:assert/strict';
import { selectDashboardSheet } from '../web/sheet-navigation.js';

test('mantiene il foglio già selezionato', async () => {
  let calls = 0;
  const experience = {
    getSelectedSheetId: async () => 'az-strutture',
    setSelectedSheetId: async () => { calls++; }
  };
  await selectDashboardSheet(experience, 'az-strutture', { delayMs: 0 });
  assert.equal(calls, 0);
});

test('verifica che QuickSight abbia cambiato foglio', async () => {
  let selected = 'az-control-tower';
  const experience = {
    getSelectedSheetId: async () => selected,
    setSelectedSheetId: async sheetId => { selected = sheetId; return { status: 'SUCCESS' }; }
  };
  await selectDashboardSheet(experience, 'az-visite', { delayMs: 0 });
  assert.equal(selected, 'az-visite');
});

test('rileva una risposta di errore che il client SDK non lancia', async () => {
  const experience = {
    getSelectedSheetId: async () => 'az-control-tower',
    setSelectedSheetId: async () => ({ status: 'ERROR', errorCode: 'SwitchRejected' })
  };
  await assert.rejects(selectDashboardSheet(experience, 'az-mezzi', { delayMs: 0 }), /SwitchRejected/);
});

test('rileva il foglio iniziale rimasto visibile', async () => {
  const experience = {
    getSelectedSheetId: async () => 'az-control-tower',
    setSelectedSheetId: async () => ({ status: 'SUCCESS' })
  };
  await assert.rejects(selectDashboardSheet(experience, 'az-autorizzazione', { attempts: 2, delayMs: 0 }), /rimasto sul foglio/);
});
