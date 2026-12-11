// Lettura di Google Calendar (e di qualunque calendario iCal) dall'indirizzo segreto in formato iCal.
// Supporta eventi singoli, tutto il giorno, fusi orari, RRULE (giornaliero/settimanale/mensile/annuale),
// EXDATE e occorrenze modificate (RECURRENCE-ID).
import { BlockList, isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { TZ, zonedToUtc, addDays, dowOf, fmtDate, parseDate, validTz, localParts } from './time.js';

export class CalError extends Error {}

// ---------- parsing ----------
const unfold = (t) => t.replace(/\r?\n[ \t]/g, '');
const unescapeText = (s) => s.replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

function parseLine(line) {
  const i = line.indexOf(':');
  if (i < 1) return null;
  const [name, ...ps] = line.slice(0, i).split(';');
  const params = {};
  for (const p of ps) {
    const [k, ...v] = p.split('=');
    params[k.toUpperCase()] = v.join('=').replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params, value: line.slice(i + 1) };
}

// ogni data diventa { y, m, d, h, mi, s, tz, allDay }: l'ora "a muro" nel suo fuso
function parseDt(value, params = {}) {
  const m = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const base = { y: +m[1], m: +m[2], d: +m[3] };
  if (m[4] === undefined) return { ...base, h: 0, mi: 0, s: 0, tz: TZ, allDay: true };
  const tz = m[7] ? 'UTC' : validTz(params.TZID) ? params.TZID : TZ;
  return { ...base, h: +m[4], mi: +m[5], s: +(m[6] ?? 0), tz, allDay: false };
}
const dtMs = (dt) => zonedToUtc(dt.y, dt.m, dt.d, dt.h, dt.mi, dt.s, dt.tz);
const dtDate = (dt) => fmtDate(dt.y, dt.m, dt.d);

function parseDuration(v) {
  const m = v.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const [, sign, w = 0, d = 0, h = 0, mi = 0, s = 0] = m;
  const ms = (((+w * 7 + +d) * 24 + +h) * 60 + +mi) * 60_000 + +s * 1000;
  return sign === '-' ? -ms : ms;
}

const DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
function parseRrule(value) {
  const o = Object.fromEntries(value.split(';').map((p) => p.split('=')).filter((p) => p.length === 2));
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(o.FREQ)) return null;
  const list = (v) => (v ? v.split(',').map(Number).filter(Number.isInteger) : []);
  return {
    freq: o.FREQ,
    interval: Math.max(1, parseInt(o.INTERVAL, 10) || 1),
    count: parseInt(o.COUNT, 10) || 0,
    untilRaw: o.UNTIL ?? null,
    bymonth: list(o.BYMONTH),
    bymonthday: list(o.BYMONTHDAY),
    byday: (o.BYDAY ? o.BYDAY.split(',') : [])
      .map((s) => s.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/))
      .filter(Boolean)
      .map((m) => ({ n: m[1] ? +m[1] : 0, dow: DOW[m[2]] })),
  };
}

function finishEvent(c) {
  if (!c.start) return null;
  const startMs = dtMs(c.start);
  let spanDays = 0;
  let durationMs = 0;
  if (c.start.allDay) {
    const days = c.end?.allDay
      ? Math.round((Date.UTC(c.end.y, c.end.m - 1, c.end.d) - Date.UTC(c.start.y, c.start.m - 1, c.start.d)) / 86_400_000)
      : c.duration != null ? Math.round(c.duration / 86_400_000) : 1;
    spanDays = Math.max(1, days);
  } else {
    durationMs = c.end ? dtMs(c.end) - startMs : c.duration ?? 0;
    if (durationMs < 0) durationMs = 0;
  }
  let rrule = c.rrule;
  if (rrule?.untilRaw) {
    const u = parseDt(rrule.untilRaw, { TZID: c.start.tz });
    if (u) rrule = { ...rrule, until: u.allDay ? zonedToUtc(...parseDate(addDays(dtDate(u), 1)), 0, 0, 0, c.start.tz) - 1 : dtMs(u) };
  }
  return {
    uid: c.uid || `${c.title}|${startMs}`,
    title: c.title || '(senza titolo)',
    location: c.location || '',
    cancelled: c.status === 'CANCELLED',
    start: c.start,
    startMs,
    allDay: c.start.allDay,
    spanDays,
    durationMs,
    rrule,
    exdates: new Set(c.exdates),
    recurrenceIdMs: c.recurrenceId ? dtMs(c.recurrenceId) : null,
  };
}

export function parseCalendar(text) {
  const lines = unfold(String(text)).split(/\r?\n/);
  if (!lines.some((l) => l.trim().toUpperCase() === 'BEGIN:VCALENDAR')) throw new CalError('Non è un calendario iCal valido');
  const events = [];
  let cur = null;
  let inAlarm = false;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; inAlarm = false; }
    else if (line === 'END:VEVENT') {
      const ev = cur && finishEvent(cur);
      if (ev) events.push(ev);
      cur = null;
    } else if (cur) {
      if (line === 'BEGIN:VALARM') inAlarm = true;
      else if (line === 'END:VALARM') inAlarm = false;
      else if (!inAlarm) {
        const p = parseLine(line);
        if (!p) continue;
        switch (p.name) {
          case 'UID': cur.uid = p.value; break;
          case 'SUMMARY': cur.title = unescapeText(p.value); break;
          case 'LOCATION': cur.location = unescapeText(p.value); break;
          case 'STATUS': cur.status = p.value.toUpperCase(); break;
          case 'DTSTART': cur.start = parseDt(p.value, p.params); break;
          case 'DTEND': cur.end = parseDt(p.value, p.params); break;
          case 'DURATION': cur.duration = parseDuration(p.value); break;
          case 'RRULE': cur.rrule = parseRrule(p.value); break;
          case 'RECURRENCE-ID': cur.recurrenceId = parseDt(p.value, p.params); break;
          case 'EXDATE':
            for (const v of p.value.split(',')) { const dt = parseDt(v, p.params); if (dt) cur.exdates.push(dtMs(dt)); }
            break;
        }
      }
    }
  }
  return { events };
}

// ---------- espansione delle ricorrenze ----------
const MAX_PERIODS = 20_000;

function monthDates(r, st, y, m) {
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let days = null;
  const intersect = (set) => { days = days ? new Set([...days].filter((d) => set.has(d))) : set; };
  if (r.bymonthday.length) {
    intersect(new Set(r.bymonthday.map((n) => (n > 0 ? n : dim + 1 + n)).filter((d) => d >= 1 && d <= dim)));
  }
  if (r.byday.length) {
    const set = new Set();
    for (const { n, dow } of r.byday) {
      const same = [];
      for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === dow) same.push(d);
      if (!n) same.forEach((d) => set.add(d));
      else { const d = n > 0 ? same[n - 1] : same[same.length + n]; if (d) set.add(d); }
    }
    intersect(set);
  }
  if (!days) days = new Set(st.d <= dim ? [st.d] : []);
  return [...days].sort((a, b) => a - b).map((d) => fmtDate(y, m, d));
}

function periodDates(r, st, k) {
  const base = dtDate(st);
  switch (r.freq) {
    case 'DAILY': {
      const ds = addDays(base, k * r.interval);
      return !r.byday.length || r.byday.some((b) => b.dow === dowOf(ds)) ? [ds] : [];
    }
    case 'WEEKLY': {
      const startDow = dowOf(base);
      const monday = addDays(base, -((startDow + 6) % 7) + k * r.interval * 7);
      const dows = r.byday.length ? r.byday.map((b) => b.dow) : [startDow];
      return [...new Set(dows)].map((dw) => addDays(monday, (dw + 6) % 7)).sort();
    }
    case 'MONTHLY': {
      const idx = st.y * 12 + (st.m - 1) + k * r.interval;
      return monthDates(r, st, Math.floor(idx / 12), (idx % 12) + 1);
    }
    case 'YEARLY': {
      const y = st.y + k * r.interval;
      return (r.bymonth.length ? r.bymonth : [st.m]).flatMap((m) => monthDates(r, st, y, m)).sort();
    }
  }
  return [];
}

export const overlaps = (start, end, from, to) => start < to && (end > from || (end === start && start >= from));

function occurrence(ev, startMs, dateStr) {
  const end = ev.allDay
    ? zonedToUtc(...parseDate(addDays(dateStr, ev.spanDays)), 0, 0, 0, ev.start.tz)
    : startMs + ev.durationMs;
  return { uid: ev.uid, title: ev.title, location: ev.location, allDay: ev.allDay, start: startMs, end };
}

function expandEvent(ev, from, to, overridden, out) {
  if (!ev.rrule) {
    const o = occurrence(ev, ev.startMs, dtDate(ev.start));
    if (overlaps(o.start, o.end, from, to)) out.push(o);
    return;
  }
  const r = ev.rrule;
  const startDate = dtDate(ev.start);
  // le occorrenze molto prima della finestra si contano soltanto (senza conversioni di fuso)
  const skipBefore = localParts(from - 2 * 86_400_000).date;
  let count = 0;
  for (let k = 0; k < MAX_PERIODS; k++) {
    for (const ds of periodDates(r, ev.start, k)) {
      if (ds < startDate) continue;
      if (r.count && ++count > r.count) return;
      if (ds < skipBefore) continue;
      const ms = zonedToUtc(...parseDate(ds), ev.start.h, ev.start.mi, ev.start.s, ev.start.tz);
      if (r.until != null && ms > r.until) return;
      if (ms >= to) return;
      if (ev.exdates.has(ms) || overridden.has(`${ev.uid}|${ms}`)) continue;
      const o = occurrence(ev, ms, ds);
      if (overlaps(o.start, o.end, from, to)) out.push(o);
    }
  }
}

// occorrenze che toccano [from, to) in ms, ordinate
export function expandCalendar(cal, from, to) {
  const overridden = new Set(cal.events.filter((e) => e.recurrenceIdMs != null).map((e) => `${e.uid}|${e.recurrenceIdMs}`));
  const out = [];
  for (const ev of cal.events) if (!ev.cancelled) expandEvent(ev, from, to, overridden, out);
  return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

// ---------- download (con protezione da indirizzi interni) ----------
const PRIVATE = new BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]])
  PRIVATE.addSubnet(a, p, 'ipv4');
// niente regola per ::ffff:0:0/96: BlockList confronta già gli IPv4 con le forme "mappate",
// e quella regola bloccherebbe qualsiasi indirizzo IPv4
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]])
  PRIVATE.addSubnet(a, p, 'ipv6');

export const isPrivateAddress = (address, family) => PRIVATE.check(address, family === 6 ? 'ipv6' : 'ipv4');

export function normalizeIcalUrl(input) {
  let u;
  try { u = new URL(String(input).trim().replace(/^webcal:/i, 'https:')); } catch { throw new CalError('Indirizzo non valido'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:') throw new CalError('Serve un indirizzo che inizia con https://');
  if (isIP(host) || !host.includes('.') || /\.(local|internal|localdomain|lan)$/i.test(host)) throw new CalError('Indirizzo non consentito');
  return u.toString();
}

const MAX_BYTES = 10 * 1024 * 1024;
async function fetchIcs(url) {
  const u = new URL(normalizeIcalUrl(url));
  for (const { address, family } of await lookup(u.hostname, { all: true })) {
    if (isPrivateAddress(address, family)) throw new CalError('Indirizzo non consentito');
  }
  const res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { accept: 'text/calendar, */*' } });
  if (!res.ok) throw new CalError(`Il server del calendario ha risposto ${res.status}`);
  const chunks = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) { await reader.cancel(); throw new CalError('Calendario troppo grande'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const cache = new Map(); // url → { at, cal }
const TTL = 5 * 60_000;

export async function loadCalendar(url, { fresh = false } = {}) {
  const hit = cache.get(url);
  if (hit && !fresh && Date.now() - hit.at < TTL) return hit.cal;
  try {
    const cal = parseCalendar(await fetchIcs(url));
    cache.set(url, { at: Date.now(), cal });
    return cal;
  } catch (e) {
    if (hit && !fresh) return hit.cal; // meglio dati vecchi che nessun dato
    throw e instanceof CalError ? e : new CalError('Calendario non raggiungibile');
  }
}

export async function getEvents(url, from, to) {
  return expandCalendar(await loadCalendar(url), from, to);
}
