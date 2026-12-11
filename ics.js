// Versione del telefono: promemoria e scadenze diventano eventi del Calendario di iOS con un avviso,
// perché senza server non c'è nessuno che mandi le notifiche.
// Il file .ics lo restituisce il service worker (sw.js) a "evento.ics": aprendolo, iOS propone "Aggiungi al calendario".

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const UNIT = { week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' };

function calendar(event) {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Quartier Generale//IT', 'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT', `DTSTAMP:${utc(Date.now())}`, ...event, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
const alarm = (text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(text)}`, 'TRIGGER:PT0M', 'END:VALARM'];

/** Promemoria: { id, text, remind_at (ms) } → evento di 15 minuti con avviso all'ora stabilita. */
export function reminderIcs(r) {
  return calendar([`UID:qg-promemoria-${r.id}@qg`, `DTSTART:${utc(r.remind_at)}`, 'DURATION:PT15M',
    `SUMMARY:${esc(r.text)}`, ...alarm(r.text)]);
}

/** Scadenza ricorrente: { id, name, cents, every, unit, nextDate } → evento ripetuto alle 9 con avviso. */
export function recurringIcs(r) {
  const [y, m, d] = r.nextDate.split('-');
  const rule = [`FREQ=${UNIT[r.unit]}`, `INTERVAL=${r.every}`];
  const day = r.anchorDay ?? Number(d);
  if (r.unit !== 'week' && day > 28) rule.push(day === 31 ? 'BYMONTHDAY=-1' : `BYMONTHDAY=${day}`);   // 31 = l'ultimo giorno del mese
  if (r.unit === 'year' && day > 28) rule.push(`BYMONTH=${Number(m)}`);
  const amount = (r.cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
  const title = `${r.name} (${amount})`;
  return calendar([`UID:qg-scadenza-${r.id}@qg`, `DTSTART:${y}${m}${d}T090000`, 'DURATION:PT15M',
    `RRULE:${rule.join(';')}`, `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc('Scadenza dal Quartier Generale: segnala il pagamento nella pagina Scadenze.')}`,
    ...alarm(`Scadenza: ${title}`)]);
}

/** Apre il file nel Calendario di iOS. Senza service worker lo scarica. */
export function openIcs(ics, name = 'evento') {
  if (navigator.serviceWorker?.controller) {
    location.href = `evento.ics?nome=${encodeURIComponent(name)}&ics=${encodeURIComponent(ics)}`;
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = `${name}.ics`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export const isLocal = () => !!globalThis.QG_LOCAL;
