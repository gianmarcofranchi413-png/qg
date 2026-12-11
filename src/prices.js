// Prezzi degli investimenti da Yahoo Finance (gratis, senza account, non ufficiale: può cambiare o bloccarsi).
// Si aggiornano una volta a settimana (domenica 20:55) o a richiesta; se non risponde resta il valore a mano.
import { db, today } from './db.js';

const UA = { 'user-agent': 'Mozilla/5.0 (QG dashboard personale)' };
export class PriceError extends Error {}

let fetchImpl = (...a) => fetch(...a);
export const setFetch = (f) => { fetchImpl = f; };   // per i test

async function getJson(url) {
  let r;
  try { r = await fetchImpl(url, { headers: UA, signal: AbortSignal.timeout(12_000) }); }
  catch { throw new PriceError('Yahoo Finance non risponde'); }
  if (!r.ok) throw new PriceError(`Yahoo Finance ha risposto ${r.status}`);
  return r.json();
}

/** Da "vwce" al simbolo Yahoo, preferendo le borse in euro (Xetra, Milano, Amsterdam, Parigi). */
export async function searchSymbol(q) {
  const j = await getJson(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`);
  const quotes = (j.quotes ?? []).filter((x) => x.symbol && x.isYahooFinance !== false);
  if (!quotes.length) return null;
  const pref = ['.DE', '.MI', '.AS', '.PA'];
  const eur = quotes.find((x) => pref.some((s) => x.symbol.endsWith(s)));
  const best = eur ?? quotes[0];
  return { symbol: best.symbol, name: best.longname || best.shortname || best.symbol };
}

const fxCache = new Map();
async function toEur(price, currency) {
  if (!currency || currency === 'EUR') return price;
  let cur = currency;
  if (cur === 'GBp' || cur === 'GBX') { price /= 100; cur = 'GBP'; }
  if (!fxCache.has(cur) || Date.now() - fxCache.get(cur).at > 3_600_000) {
    const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${cur}EUR=X?range=5d&interval=1d`);
    const rate = j.chart?.result?.[0]?.meta?.regularMarketPrice;
    if (!rate) throw new PriceError(`Cambio ${cur}/EUR non disponibile`);
    fxCache.set(cur, { rate, at: Date.now() });
  }
  return price * fxCache.get(cur).rate;
}

/** Ultimo prezzo di chiusura in centesimi di euro. */
export async function quote(symbol) {
  const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`);
  const meta = j.chart?.result?.[0]?.meta;
  if (!meta?.regularMarketPrice) throw new PriceError(`Nessun prezzo per ${symbol}`);
  return { cents: Math.round((await toEur(meta.regularMarketPrice, meta.currency)) * 100), currency: meta.currency, name: meta.longName || meta.shortName };
}

/**
 * Aggiorna i prezzi di tutte le posizioni con ticker e salva il punto della settimana (per lo storico).
 * → { updated, failed: [{ name, error }] }
 */
export async function updatePrices(userId, date = today()) {
  const rows = db.prepare('SELECT * FROM holdings WHERE user_id = ? AND ticker IS NOT NULL').all(userId);
  const failed = [];
  let updated = 0;
  for (const h of rows) {
    try {
      const q = await quote(h.ticker);
      db.prepare('UPDATE holdings SET price_cents = ?, price_at = ? WHERE id = ?').run(q.cents, Date.now(), h.id);
      updated++;
    } catch (e) { failed.push({ name: h.name, error: e.message }); }
  }
  snapshot(userId, date);
  return { updated, failed };
}

/** Salva il valore di oggi di ogni posizione dei risparmi (anche quelle senza ticker). */
export function snapshot(userId, date = today()) {
  const rows = db.prepare(
    `SELECT h.*, (SELECT COALESCE(SUM(cents), 0) FROM pot_moves m WHERE m.holding_id = h.id) AS versato
     FROM holdings h WHERE h.user_id = ?`
  ).all(userId);
  const put = db.prepare('INSERT OR REPLACE INTO price_history (holding_id, date, price_cents, value_cents) VALUES (?, ?, ?, ?)');
  for (const h of rows) {
    const market = h.ticker && h.units > 0 && h.price_cents != null && !(h.manual_at && h.manual_at > (h.price_at ?? 0));
    const value = market ? Math.round(h.units * h.price_cents) : h.manual_cents ?? h.versato;
    put.run(h.id, date, h.price_cents, value);
  }
}
