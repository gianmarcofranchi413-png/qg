// Date in italiano per to-do e promemoria: "domani", "lunedì", "25/12", "18:30", "tra 2 ore".
import { today, addDays, localParts, zonedToUtc, parseDate, isRealDate, fmtDate } from './time.js';

const WEEKDAYS = { domenica: 0, lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, sabato: 6 };
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[.,;:!?]+$/, '');

// "oggi" | "domani" | "dopodomani" | giorno della settimana (il prossimo) | gg/mm[/aa[aa]] → 'YYYY-MM-DD'
export function resolveDay(token, nowMs = Date.now()) {
  const t = norm(token);
  const base = today(nowMs);
  if (t === 'oggi') return base;
  if (t === 'domani') return addDays(base, 1);
  if (t === 'dopodomani') return addDays(base, 2);
  if (t in WEEKDAYS) return addDays(base, ((WEEKDAYS[t] - localParts(nowMs).dow + 7) % 7) || 7);

  const m = t.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  let y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : localParts(nowMs).y;
  if (!isRealDate(y, mo, d)) return null;
  let s = fmtDate(y, mo, d);
  if (!m[3] && s < base) {
    y += 1; // senza anno e già passata → anno prossimo
    if (!isRealDate(y, mo, d)) return null;
    s = fmtDate(y, mo, d);
  }
  return s;
}

// "comprare pane domani" → { text: 'comprare pane', due: '2026-12-08' }
export function parseDueSuffix(input, nowMs = Date.now()) {
  const tokens = String(input ?? '').trim().split(/\s+/);
  if (tokens.length > 1) {
    const due = resolveDay(tokens.at(-1), nowMs);
    if (due) return { text: tokens.slice(0, -1).join(' '), due };
  }
  return { text: tokens.join(' '), due: null };
}

const parseTime = (t) => {
  const m = t?.match(/^(\d{1,2})(?:[:.](\d{2}))?$/);
  if (!m || +m[1] > 23 || +(m[2] ?? 0) > 59) return null;
  return { h: +m[1], mi: +(m[2] ?? 0) };
};

const UNITS = [
  [/^(min|minut[oi]|m)$/, 60_000],
  [/^(or[ae]|h)$/, 3_600_000],
  [/^(giorn[oi]|g)$/, 86_400_000],
];

// Fine di un evento: "dalle 15 alle 17" · "15-17" · "9:30-11" · "fino alle 23" · "per 2 ore" · "per 45 minuti".
// → { input: testo con solo l'inizio (es. "alle 15"), end: { h, mi } | null, durationMs: number | null }
const T = '(\\d{1,2}(?:[:.]\\d{2})?)';
const END = [
  // "dalle 15 alle 17", "dalle 15:00 alle 16.30", "dalle ore 9 alle ore 11"
  [new RegExp(`(^|\\s)dalle\\s+(?:ore\\s+)?${T}\\s+(?:alle|a)\\s+(?:ore\\s+)?${T}(?=[\\s,;!?]|$)`, 'i'), (m) => [m[2], m[3]]],
  // "15-17", "15:00-16:30", "alle 9-11", "ore 9 - 11"
  [new RegExp(`(^|\\s)(?:(alle|ore|h)\\s+)?${T}\\s*[-–]\\s*${T}(?=[\\s,;!?]|$)`, 'i'),
    (m) => (m[2] || /[:.]/.test(m[3] + m[4]) ? [m[3], m[4]] : null)], // "10-12" senza "alle" né ":" potrebbe essere una data
];

export function extractEnd(input) {
  let s = String(input ?? '');
  for (const [re, pick] of END) {
    const m = s.match(re);
    const r = m && pick(m);
    if (r && parseTime(r[0]) && parseTime(r[1])) {
      return { input: `${s.slice(0, m.index)}${m[1]}alle ${r[0]}${s.slice(m.index + m[0].length)}`.trim(), end: parseTime(r[1]), durationMs: null };
    }
  }
  let m = s.match(/(^|\s)fino\s+alle\s+(?:ore\s+)?(\d{1,2}(?:[:.]\d{2})?)(?=[\s,;!?]|$)/i);
  if (m && parseTime(m[2])) {
    return { input: `${s.slice(0, m.index)}${s.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim(), end: parseTime(m[2]), durationMs: null };
  }
  m = s.match(/(^|\s)per\s+(\d+(?:[.,]\d+)?)\s*(h|or[ae]|min|minut[oi])(?=[\s,;!?]|$)/i);
  if (m) {
    const n = Number(m[2].replace(',', '.'));
    const ms = Math.round(n * (/^(h|or)/i.test(m[3]) ? 3_600_000 : 60_000));
    if (ms > 0 && ms <= 7 * 86_400_000) {
      return { input: `${s.slice(0, m.index)}${s.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim(), end: null, durationMs: ms };
    }
  }
  return { input: s.trim(), end: null, durationMs: null };
}

// Evento con inizio e fine: { at, endAt, text } · { error } · null. Senza fine indicata dura 1 ora;
// se la fine è prima dell'inizio (es. "dalle 22 alle 2") passa al giorno dopo.
export function parseEvent(input, nowMs = Date.now()) {
  const ex = extractEnd(input);
  const p = parseReminder(ex.input, nowMs);
  if (!p || p.error) return p;
  let endAt = p.at + (ex.durationMs ?? 3_600_000);
  if (ex.end) {
    const [y, mo, d] = parseDate(localParts(p.at).date);
    endAt = zonedToUtc(y, mo, d, ex.end.h, ex.end.mi);
    if (endAt <= p.at) endAt += 86_400_000;
  }
  return { ...p, endAt };
}

// c'è un orario esplicito? ("15:00", "alle 9", "tra 2 ore")
export const hasExplicitTime = (s) =>
  /(^|\s)\d{1,2}[:.]\d{2}([\s,;!?]|$)|(^|\s)(alle|ore|h|dalle)\s+\d{1,2}([\s:.,;!?]|$)|^(tra|fra)\s+\d+\s/i.test(String(s ?? ''));

// "18:30 chiamare Anna" · "domani 9:00 dentista" · "25/12 alle 10 auguri" · "tra 2 ore pasta"
// → { at: ms, text } oppure { error } / null se non riconosciuto
export function parseReminder(input, nowMs = Date.now()) {
  const tk = String(input ?? '').trim().split(/\s+/).filter(Boolean);
  if (!tk.length) return null;

  if (/^(tra|fra)$/i.test(tk[0]) && /^\d+$/.test(tk[1] ?? '') && tk[2]) {
    const unit = UNITS.find(([re]) => re.test(norm(tk[2])));
    const text = tk.slice(3).join(' ');
    if (unit && text) return { at: nowMs + +tk[1] * unit[1], text };
  }

  // data e ora possono stare ovunque: "domani 15:00 dentista" · "dentista domani alle 15" · "cena il 25/12 alle 20"
  const used = new Set();
  let date = null;
  let time = null;
  for (let i = 0; i < tk.length; i++) {
    if (!date) {
      const d = resolveDay(tk[i], nowMs);
      if (d) {
        date = d;
        used.add(i);
        if (i > 0 && /^(il|per|di)$/i.test(tk[i - 1])) used.add(i - 1);
        continue;
      }
    }
    if (!time) {
      const tok = tk[i].replace(/[,;!?]+$/, '');
      const prep = i > 0 && /^(alle|ore|h|dalle)$/i.test(tk[i - 1]);
      // un'ora senza ":" o "." (es. "9") vale solo dopo "alle"/"ore"
      if (parseTime(tok) && (prep || /[:.]/.test(tok))) {
        time = parseTime(tok);
        used.add(i);
        if (prep) used.add(i - 1);
      }
    }
  }
  if (!date && !time) return null;
  const text = tk.filter((_, i) => !used.has(i)).join(' ');
  if (!text) return null;

  const t = time ?? { h: 9, mi: 0 };
  const at = (day) => { const [y, m, d] = parseDate(day); return zonedToUtc(y, m, d, t.h, t.mi); };
  let when = at(date ?? today(nowMs));
  if (when <= nowMs) {
    if (date) return { error: 'passato' };
    when = at(addDays(today(nowMs), 1)); // solo l'ora, già passata oggi → domani
  }
  return { at: when, text };
}
