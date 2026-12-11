// Testi per Telegram: agenda, to-do, spesa e briefing mattutino.
import { agendaDays } from './agenda.js';
import { listReminders, listShopping, listTodos } from './planner.js';
import { addDays, ddmm, localParts, today } from './time.js';
import { upcoming } from './recurring.js';
import { wealth } from './money.js';
import { formatEuro } from './parser.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const dayLabel = (date) => cap(DAY.format(new Date(`${date}T12:00:00Z`)));

export function dueLabel(due, base = today()) {
  if (!due) return '';
  if (due < base) return `⚠️ scaduta ${ddmm(due)}`;
  if (due === base) return 'oggi';
  if (due === addDays(base, 1)) return 'domani';
  return ddmm(due);
}

export function whenLabel(ms, nowMs = Date.now()) {
  const lp = localParts(ms);
  const base = today(nowMs);
  const day = lp.date === base ? 'oggi' : lp.date === addDays(base, 1) ? 'domani' : ddmm(lp.date);
  return `${day} alle ${lp.time}`;
}

const eventLine = (ev) => {
  const when = ev.allDay || (!ev.time && !ev.endTime) ? 'Tutto il giorno'
    : ev.time && ev.endTime ? `${ev.time}–${ev.endTime}`
    : ev.time ? ev.time : `fino alle ${ev.endTime}`;
  return `• ${when} · ${ev.title}${ev.location ? ` (${ev.location})` : ''}`;
};

export function agendaText(agenda, { hideEmpty = false } = {}) {
  if (!agenda.configured) return 'Google Calendar non è collegato. Collegalo dalla dashboard (Oggi → Impostazioni).';
  if (agenda.error) return `⚠️ ${agenda.error}`;
  const days = hideEmpty ? agenda.days.filter((d) => d.events.length) : agenda.days;
  if (!days.length) return 'Nessun impegno in calendario.';
  return days
    .map((d) => `📅 ${dayLabel(d.date)}\n${d.events.length ? d.events.map(eventLine).join('\n') : '• nessun impegno'}`)
    .join('\n\n');
}

export const todoLine = (t, base) => `#${t.id} ${t.text}${t.due ? ` · ${dueLabel(t.due, base)}` : ''}`;

export function todosText(userId) {
  const { open } = listTodos(userId);
  if (!open.length) return 'Nessuna attività da fare. 🎉';
  const base = today();
  return `📝 Da fare\n${open.map((t) => todoLine(t, base)).join('\n')}\n\n/fatto N per completare`;
}

export function shoppingText(userId) {
  const { open } = listShopping(userId);
  if (!open.length) return 'La lista della spesa è vuota.';
  return `🛒 Lista della spesa\n${open.map((s) => `#${s.id} ${s.text}`).join('\n')}\n\n/preso N per spuntare`;
}

// Riepilogo: al mattino "Buongiorno", più tardi "Riepilogo"; dalle 18 aggiunge anche gli impegni di domani.
export async function buildBriefing(userId, nowMs = Date.now()) {
  const date = today(nowMs);
  const h = localParts(nowMs).h;
  const out = [h < 12 ? `☀️ Buongiorno! ${dayLabel(date)}` : `📋 Riepilogo · ${dayLabel(date)}`];

  const agenda = await agendaDays(userId, date, h >= 18 ? 2 : 1);
  if (agenda.configured) {
    if (agenda.error) out.push(`📅 Calendario non disponibile: ${agenda.error}`);
    else {
      agenda.days.forEach((d, i) => {
        out.push(`📅 ${i ? 'Domani' : 'Oggi'}\n${d.events.length ? d.events.map(eventLine).join('\n') : 'Nessun impegno in calendario.'}`);
      });
    }
  }

  const rem = listReminders(userId).filter((r) => localParts(r.remind_at).date === date);
  if (rem.length) out.push(`⏰ Promemoria\n${rem.map((r) => `• ${localParts(r.remind_at).time} ${r.text}`).join('\n')}`);

  const { open } = listTodos(userId);
  if (open.length) {
    const shown = open.slice(0, 8).map((t) => `• ${t.text}${t.due ? ` · ${dueLabel(t.due, date)}` : ''}`);
    if (open.length > shown.length) shown.push(`…e altre ${open.length - shown.length} (/todo)`);
    out.push(`📝 Da fare\n${shown.join('\n')}`);
  }

  const shop = listShopping(userId).open.length;
  if (shop) out.push(`🛒 Spesa: ${shop} ${shop === 1 ? 'articolo' : 'articoli'} (/spesa)`);

  const dues = upcoming(userId, 3, date);
  if (dues.length) out.push(`🧾 Scadenze\n${dues.map((d) => `• ${d.name} ${formatEuro(d.cents)} · ${d.late ? 'in ritardo' : dueLabel(d.due, date)}`).join('\n')}`);

  const w = wealth(userId);
  out.push(`💶 Disponibile: ${formatEuro(w.available)}`);
  return out.join('\n\n');
}
