// Collegamento a Google Calendar con OAuth 2.0 (lettura e scrittura del calendario principale).
// Flusso "authorization code" con PKCE; i token restano sul server, nel database.
import { createHash, randomBytes } from 'node:crypto';
import { db } from './db.js';
import { CalError, overlaps } from './calendar.js';
import { TZ, addDays, localParts, parseDate, zonedToUtc } from './time.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/calendar/v3/calendars/primary';
const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const SCOPES = ['openid', 'email', CAL_SCOPE];

export class GoogleError extends CalError {
  constructor(message, { status = 502, needsReconnect = false } = {}) {
    super(message);
    this.status = status; // stato HTTP da restituire alla dashboard (mai 401: vorrebbe dire "non autenticato")
    this.needsReconnect = needsReconnect;
  }
}
const RECONNECT = 'Google ha revocato l\'accesso: ricollega il calendario dalle impostazioni';

// ---------- configurazione ----------
const clientId = () => process.env.GOOGLE_CLIENT_ID || '';
const clientSecret = () => process.env.GOOGLE_CLIENT_SECRET || '';
// sul telefono (versione iPhone) il token arriva direttamente dal browser: basta l'ID del client
export const googleConfigured = () => !!(clientId() && (clientSecret() || globalThis.QG_LOCAL));
export const redirectUri = () =>
  process.env.GOOGLE_REDIRECT_URI || `http://localhost:${process.env.PORT || 3000}/api/google/callback`;

// ---------- account collegato ----------
const row = (userId) => db.prepare('SELECT * FROM google_accounts WHERE user_id = ?').get(userId);

export function googleStatus(userId) {
  const r = row(userId);
  return { connected: !!r, email: r?.email ?? null, needsReconnect: !!r?.broken };
}
export const googleConnected = (userId) => !!row(userId);

const cache = new Map(); // userId → { at, from, to, events }
const inflight = new Map(); // userId → Promise (un solo refresh alla volta)
const dropCache = (userId) => cache.delete(userId);

export async function disconnectGoogle(userId) {
  const r = row(userId);
  db.prepare('DELETE FROM google_accounts WHERE user_id = ?').run(userId);
  dropCache(userId);
  if (r) {
    // revoca lato Google: se fallisce pazienza, l'accesso locale è comunque rimosso
    await fetch(REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: globalThis.QG_LOCAL ? r.access_token ?? '' : r.refresh_token }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }
}

// ---------- autorizzazione ----------
const pending = new Map(); // state → { userId, verifier, exp }
const STATE_TTL = 10 * 60_000;
const b64url = (buf) => buf.toString('base64url');

export function authUrl(userId) {
  const now = Date.now();
  for (const [k, v] of pending) if (v.exp < now) pending.delete(k);
  if (pending.size > 500) throw new GoogleError('Troppe richieste, riprova tra poco', { status: 429 });
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(32));
  pending.set(state, { userId, verifier, exp: now + STATE_TTL });
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline', // serve il refresh token
    prompt: 'consent', // senza, Google lo restituisce solo la prima volta
    state,
    code_challenge: b64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  }).toString();
  return u.toString();
}

async function tokenRequest(params) {
  let res;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GoogleError('Google non è raggiungibile');
  }
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

const emailFromIdToken = (t) => {
  try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString('utf8')).email ?? null; }
  catch { return null; }
};

// Conclude il collegamento. `userId` è l'utente con la sessione aperta: deve coincidere con quello
// che ha avviato il flusso (altrimenti qualcuno potrebbe collegare il proprio Google all'account altrui).
export async function finishAuth(userId, code, state) {
  const p = pending.get(state);
  pending.delete(state); // monouso
  if (!p || p.exp < Date.now() || p.userId !== userId) throw new GoogleError('Richiesta scaduta, riprova', { status: 400 });

  const { ok, data } = await tokenRequest({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: p.verifier,
  });
  if (!ok || !data.access_token) throw new GoogleError('Google ha rifiutato il collegamento', { status: 400 });
  if (!String(data.scope ?? '').split(' ').includes(CAL_SCOPE)) {
    throw new GoogleError('Serve il permesso di modificare gli eventi del calendario', { status: 400 });
  }
  const refresh = data.refresh_token ?? row(userId)?.refresh_token;
  if (!refresh) throw new GoogleError('Google non ha concesso l\'accesso permanente, riprova', { status: 400 });

  db.prepare(
    `INSERT INTO google_accounts (user_id, email, refresh_token, access_token, expires_at, broken)
     VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, refresh_token = excluded.refresh_token,
       access_token = excluded.access_token, expires_at = excluded.expires_at, broken = 0`
  ).run(userId, emailFromIdToken(data.id_token), refresh, data.access_token, Date.now() + (data.expires_in ?? 3600) * 1000);
  dropCache(userId);
}

// ---------- token d'accesso ----------
function refreshAccess(userId, r) {
  if (!inflight.has(userId)) {
    inflight.set(userId, (async () => {
      const { ok, data } = await tokenRequest({ grant_type: 'refresh_token', refresh_token: r.refresh_token });
      if (!ok) {
        if (data.error === 'invalid_grant') { // revocato dall'utente o scaduto (app in modalità "Test")
          db.prepare('UPDATE google_accounts SET broken = 1, access_token = NULL, expires_at = 0 WHERE user_id = ?').run(userId);
          throw new GoogleError(RECONNECT, { status: 409, needsReconnect: true });
        }
        throw new GoogleError('Google non ha rinnovato l\'accesso, riprova');
      }
      db.prepare('UPDATE google_accounts SET access_token = ?, expires_at = ? WHERE user_id = ?')
        .run(data.access_token, Date.now() + (data.expires_in ?? 3600) * 1000, userId);
      return data.access_token;
    })().finally(() => inflight.delete(userId)));
  }
  return inflight.get(userId);
}

async function accessToken(userId) {
  const r = row(userId);
  if (!r) throw new GoogleError('Google Calendar non è collegato', { status: 409 });
  if (r.broken) throw new GoogleError(RECONNECT, { status: 409, needsReconnect: true });
  if (r.access_token && r.expires_at > Date.now() + 60_000) return r.access_token;
  // sul telefono non c'è un refresh token: il token si rinnova riaprendo il collegamento (vedi phone/boot.js)
  if (globalThis.QG_LOCAL) throw new GoogleError('Accesso a Google scaduto: ricollega il calendario dalle impostazioni', { status: 409, needsReconnect: true });
  return refreshAccess(userId, r);
}

// ---------- chiamate all'API ----------
function apiError(status, data) {
  const text = JSON.stringify(data?.error ?? '');
  if (status === 403 && /accessNotConfigured|has not been used|is disabled/i.test(text)) {
    return new GoogleError('Abilita la "Google Calendar API" nel progetto Google Cloud');
  }
  if (status === 404 || status === 410) return new GoogleError('Evento non trovato', { status: 404 });
  if (status === 403) return new GoogleError('Google non ti consente di modificare questo evento', { status: 403 });
  if (status === 400) return new GoogleError('Google ha rifiutato i dati dell\'evento', { status: 400 });
  return new GoogleError('Google Calendar non ha risposto come previsto');
}

async function gcal(userId, method, path, { query, body } = {}, retry = true) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(query ?? {})) if (v != null) url.searchParams.set(k, v);
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${await accessToken(userId)}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    throw e instanceof GoogleError ? e : new GoogleError('Google Calendar non è raggiungibile');
  }
  if (res.status === 401 && retry) { // token respinto: ne chiedo uno nuovo e riprovo una volta
    db.prepare('UPDATE google_accounts SET expires_at = 0 WHERE user_id = ?').run(userId);
    return gcal(userId, method, path, { query, body }, false);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw apiError(res.status, data);
  return data;
}

// ---------- lettura ----------
// evento Google → occorrenza nello stesso formato di calendar.js (+ id e flag per la modifica)
function toOccurrence(e) {
  if (e.status === 'cancelled') return null;
  if (e.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return null; // invito rifiutato
  const allDay = !!e.start?.date;
  let start, end;
  if (allDay) {
    start = zonedToUtc(...parseDate(e.start.date));
    end = e.end?.date ? zonedToUtc(...parseDate(e.end.date)) : zonedToUtc(...parseDate(addDays(e.start.date, 1)));
  } else {
    start = Date.parse(e.start?.dateTime);
    end = e.end?.dateTime ? Date.parse(e.end.dateTime) : start;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const mine = !e.attendees || e.organizer?.self || e.guestsCanModify;
  return {
    uid: e.id, id: e.id, title: e.summary || '(senza titolo)', location: e.location || '', allDay, start, end,
    recurring: !!e.recurringEventId,
    editable: (e.eventType ?? 'default') === 'default' && !e.locked && !!mine,
  };
}

const CACHE_TTL = 2 * 60_000;
const WINDOW_MS = 14 * 86_400_000;

async function fetchWindow(userId, from, to) {
  const out = [];
  let pageToken;
  for (let i = 0; i < 10; i++) {
    const page = await gcal(userId, 'GET', '/events', {
      query: {
        singleEvents: 'true', orderBy: 'startTime', maxResults: '250', pageToken,
        timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(),
      },
    });
    for (const e of page.items ?? []) { const o = toOccurrence(e); if (o) out.push(o); }
    pageToken = page.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

// occorrenze che toccano [from, to) in ms. Scarica una finestra di due settimane a partire da inizio giornata
// e la riusa per 2 minuti: lo scheduler chiede ogni 30 secondi e non deve interrogare Google ogni volta.
export async function googleEvents(userId, from, to) {
  let c = cache.get(userId);
  if (!c || Date.now() - c.at > CACHE_TTL || from < c.from || to > c.to) {
    const f = zonedToUtc(...parseDate(localParts(from).date));
    const t = Math.max(to, f + WINDOW_MS);
    c = { at: Date.now(), from: f, to: t, events: await fetchWindow(userId, f, t) };
    cache.set(userId, c);
  }
  return c.events
    .filter((o) => overlaps(o.start, o.end, from, to))
    .sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

// ---------- scrittura ----------
// ev: { title, location, allDay, start, end } con start/end 'YYYY-MM-DD' (tutto il giorno, end incluso)
// oppure 'YYYY-MM-DDTHH:MM' (ora locale, fuso TZ).
function eventBody(ev) {
  const body = { summary: ev.title, location: ev.location || null };
  if (ev.allDay) {
    body.start = { date: ev.start, dateTime: null, timeZone: null };
    body.end = { date: addDays(ev.end, 1), dateTime: null, timeZone: null }; // in Google la fine è esclusa
  } else {
    body.start = { dateTime: `${ev.start}:00`, timeZone: TZ, date: null };
    body.end = { dateTime: `${ev.end}:00`, timeZone: TZ, date: null };
  }
  return body;
}

const idPath = (id) => `/events/${encodeURIComponent(id)}`;

export async function createGoogleEvent(userId, ev) {
  const body = eventBody(ev);
  // in creazione i campi null non servono
  for (const k of ['start', 'end']) for (const f of Object.keys(body[k])) if (body[k][f] == null) delete body[k][f];
  if (body.location == null) delete body.location;
  const r = await gcal(userId, 'POST', '/events', { query: { sendUpdates: 'none' }, body });
  dropCache(userId);
  return r.id;
}

export async function updateGoogleEvent(userId, id, ev) {
  await gcal(userId, 'PATCH', idPath(id), { query: { sendUpdates: 'none' }, body: eventBody(ev) });
  dropCache(userId);
}

export async function deleteGoogleEvent(userId, id) {
  await gcal(userId, 'DELETE', idPath(id), { query: { sendUpdates: 'none' } });
  dropCache(userId);
}
