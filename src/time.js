// Date e orari nel fuso dell'utente (TZ), senza dipendenze.

export const TZ = process.env.TZ || 'Europe/Rome';

const formatters = new Map();
function formatter(tz) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(tz, f);
  }
  return f;
}

export function validTz(tz) {
  if (!tz) return false;
  try { formatter(tz); return true; } catch { return false; }
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
export const fmtDate = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

export function localParts(ms = Date.now(), tz = TZ) {
  const p = {};
  for (const { type, value } of formatter(tz).formatToParts(ms)) p[type] = value;
  const y = +p.year, m = +p.month, d = +p.day, h = +p.hour % 24, mi = +p.minute, s = +p.second;
  return {
    y, m, d, h, mi, s,
    date: fmtDate(y, m, d),
    time: `${pad(h)}:${pad(mi)}`,
    dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), // 0 = domenica
  };
}

const offsetMs = (ms, tz) => {
  const p = localParts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
};

// Ora "a muro" in un fuso → istante UTC (ms). Gestisce il cambio ora legale.
export function zonedToUtc(y, m, d, h = 0, mi = 0, s = 0, tz = TZ) {
  const guess = Date.UTC(y, m - 1, d, h, mi, s);
  let t = guess - offsetMs(guess, tz);
  const off2 = offsetMs(t, tz);
  if (guess - off2 !== t) t = guess - off2;
  return t;
}

export const today = (ms = Date.now()) => localParts(ms).date;

export const parseDate = (s) => s.split('-').map(Number); // 'YYYY-MM-DD' → [y, m, d]

export function addDays(dateStr, n) {
  const [y, m, d] = parseDate(dateStr);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function isRealDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export const dowOf = (dateStr) => new Date(`${dateStr}T00:00:00Z`).getUTCDay();

// [inizio, fine) del giorno locale in ms
export function dayRange(dateStr, tz = TZ) {
  const [y, m, d] = parseDate(dateStr);
  const [y2, m2, d2] = parseDate(addDays(dateStr, 1));
  return [zonedToUtc(y, m, d, 0, 0, 0, tz), zonedToUtc(y2, m2, d2, 0, 0, 0, tz)];
}

export const ddmm = (dateStr) => dateStr.slice(5).split('-').reverse().join('/');
