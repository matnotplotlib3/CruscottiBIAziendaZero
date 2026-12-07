const DAY = 24 * 60 * 60 * 1000;

function parseDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) throw new Error('Inserisci una data valida.');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw new Error('Inserisci una data valida.');
  return date;
}

export function shiftDay(value, days) {
  return new Date(parseDay(value).valueOf() + days * DAY).toISOString().slice(0, 10);
}

export function currentYearPeriod(today = new Date()) {
  const year = today.getFullYear();
  return { mode: 'year', year: String(year), month: `${year}-01`, start: `${year}-01-01`, end: `${year}-12-31` };
}

export function resolvePeriod(period, today = new Date()) {
  const todayDay = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  let start;
  let end;
  if (period.mode === 'year') {
    const year = Number(period.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('Indica un anno tra 2000 e 2100.');
    start = `${year}-01-01`;
    end = `${year}-12-31`;
  } else if (period.mode === 'month') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period.month))) throw new Error('Seleziona un mese.');
    start = `${period.month}-01`;
    end = shiftDay(new Date(Date.UTC(Number(period.month.slice(0, 4)), Number(period.month.slice(5, 7)), 1)).toISOString().slice(0, 10), -1);
  } else if (period.mode === 'range' || period.mode === 'from') {
    start = period.start;
    end = period.mode === 'from' ? todayDay : period.end;
  } else throw new Error('Seleziona una finestra temporale.');
  const startDate = parseDay(start);
  const endDate = parseDay(end);
  if (endDate < startDate) throw new Error('La data finale deve essere successiva o uguale a quella iniziale.');
  const endExclusive = shiftDay(end, 1);
  return {
    start, end, endExclusive,
    parameters: [
      { Name: 'DataInizio', Values: [`${start}T00:00:00.000Z`] },
      { Name: 'DataFine', Values: [`${endExclusive}T00:00:00.000Z`] }
    ]
  };
}
