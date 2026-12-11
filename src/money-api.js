// API di Pocket, Risparmi, investimenti, scadenze e recap annuale.
// Restituisce { status, data } oppure null se il percorso non è di sua competenza.
import { parseAmountToCents } from './parser.js';
import {
  addHolding, avgMonthlyExpense, buy, createPot, deleteHolding, deleteMove, deletePot, deposit, getProfile, pots, sell,
  setAvailableNow, spendFrom, transfer, updateHolding, updatePot, updateProfile, wealth, wealthSeries, withdrawBack,
} from './money.js';
import { PriceError, searchSymbol, updatePrices } from './prices.js';
import { addRecurring, deleteRecurring, monthView, settle, upcoming, updateRecurring } from './recurring.js';
import { recap } from './recap.js';
import { thisMonth, today } from './db.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const ok = (data = { ok: true }, status = 200) => ({ status, data });
const cents = (v, { allowNull = false } = {}) => {
  if (allowNull && (v == null || v === '')) return null;
  const c = parseAmountToCents(String(v ?? ''));
  if (!c) throw fail(400, 'Importo non valido');
  return c;
};
const signedCents = (v) => {
  const s = String(v ?? '').trim();
  const neg = /^[-−]/.test(s);
  const c = parseAmountToCents(s.replace(/^[-−+]\s*/, '')) ?? (/^0([.,]0+)?$/.test(s.replace(/^[-−+]/, '')) ? 0 : null);
  if (c == null) throw fail(400, 'Importo non valido');
  return neg ? -c : c;
};
const units = (v) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  if (!(n > 0) || n > 1e9) throw fail(400, 'Quote non valide');
  return n;
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateOr = (d) => { if (d == null || d === '') return today(); if (!DATE.test(d)) throw fail(400, 'Data non valida'); return d; };

export async function moneyApi(user, method, path, url, readJson) {
  const uid = user.id;
  let m;

  // ───────── Soldi in generale ─────────
  if (path === '/api/wealth' && method === 'GET') {
    const w = wealth(uid);
    return ok({
      available: w.available, pocket: w.pocket, savings: w.savings, invested: w.savingPots.filter((p) => p.role === 'invest').reduce((a, p) => a + p.value, 0), savingsBook: w.savingsBook, total: w.total, opening: w.opening,
      series: wealthSeries(uid), avgExpense: avgMonthlyExpense(uid), upcoming: upcoming(uid, 10), eveningOn: !!getProfile(uid).evening_on,
    });
  }
  if (path === '/api/profile' && method === 'PUT') {
    const b = await readJson();
    if (b.available != null && b.available !== '') setAvailableNow(uid, signedCents(b.available));
    if (typeof b.eveningOn === 'boolean') updateProfile(uid, { eveningOn: b.eveningOn });
    return ok();
  }

  // ───────── Pocket e sottosezioni dei risparmi ─────────
  if (path === '/api/pots' && method === 'GET') {
    const kind = url.searchParams.get('kind') === 'saving' ? 'saving' : 'pocket';
    return ok({ pots: pots(uid, kind), avgExpense: kind === 'saving' ? avgMonthlyExpense(uid) : null, wealth: kind === 'saving' ? wealthSeries(uid) : null });
  }
  if (path === '/api/pots' && method === 'POST') {
    const b = await readJson();
    return ok(createPot(uid, { kind: b.kind, name: b.name, goal: cents(b.goal, { allowNull: true }) }), 201);
  }
  if ((m = path.match(/^\/api\/pots\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === 'PATCH') {
      const b = await readJson();
      updatePot(uid, id, { name: b.name, goal: 'goal' in b ? cents(b.goal, { allowNull: true }) : undefined });
      return ok();
    }
    if (method === 'DELETE') { deletePot(uid, id); return ok(); }
  }
  if ((m = path.match(/^\/api\/pots\/(\d+)\/(deposit|back|spend|holdings)$/)) && method === 'POST') {
    const id = Number(m[1]);
    const b = await readJson();
    if (m[2] === 'deposit') return ok(deposit(uid, id, cents(b.amount), { holdingId: b.holdingId ? Number(b.holdingId) : null, note: b.note, date: dateOr(b.date), existing: b.from === 'existing' }));
    if (m[2] === 'back') return ok(withdrawBack(uid, id, cents(b.amount), { note: b.note, date: dateOr(b.date) }));
    if (m[2] === 'spend') {
      const r = spendFrom(uid, id, cents(b.amount), String(b.place ?? ''), { date: dateOr(b.date) });
      return ok({ balance: r.balance, category: r.tx.category, needsCategory: r.tx.needsCategory });
    }
    return ok(addHolding(uid, id, { name: b.name, place: b.place, ticker: b.ticker || null }), 201);
  }
  if (path === '/api/transfer' && method === 'POST') {
    const b = await readJson();
    transfer(uid, b.from ? Number(b.from) : null, b.to ? Number(b.to) : null, cents(b.amount));
    return ok();
  }

  // ───────── Posizioni e investimenti ─────────
  if ((m = path.match(/^\/api\/holdings\/(\d+)$/))) {
    const id = Number(m[1]);
    if (method === 'PATCH') {
      const b = await readJson();
      return ok(updateHolding(uid, id, {
        name: b.name, place: b.place, ticker: 'ticker' in b ? b.ticker || null : undefined,
        units: b.units != null && b.units !== '' ? Number(String(b.units).replace(',', '.')) : undefined,
        manualCents: 'manual' in b ? cents(b.manual, { allowNull: true }) : undefined,
      }));
    }
    if (method === 'DELETE') return deleteHolding(uid, id) ? ok() : ok({ error: 'Non trovata' }, 404);
  }
  if ((m = path.match(/^\/api\/holdings\/(\d+)\/(buy|sell)$/)) && method === 'POST') {
    const b = await readJson();
    const potId = Number(b.potId);
    if (m[2] === 'buy') buy(uid, potId, Number(m[1]), units(b.units), cents(b.amount), dateOr(b.date), { existing: b.from === 'existing' });
    else sell(uid, potId, Number(m[1]), units(b.units), cents(b.amount), dateOr(b.date));
    return ok();
  }
  if ((m = path.match(/^\/api\/moves\/(\d+)$/)) && method === 'DELETE') { deleteMove(uid, Number(m[1])); return ok(); }
  if (path === '/api/prices/update' && method === 'POST') return ok(await updatePrices(uid));
  if (path === '/api/symbol' && method === 'GET') {
    const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 40);
    if (!q) throw fail(400, 'Scrivi cosa cercare');
    try { return ok((await searchSymbol(q)) ?? { symbol: null }); }
    catch (e) { if (e instanceof PriceError) throw fail(502, e.message); throw e; }
  }

  // ───────── Scadenze e ricorrenti ─────────
  if (path === '/api/recurring' && method === 'GET') {
    const month = url.searchParams.get('month') || thisMonth();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw fail(400, 'Mese non valido');
    return ok({ month, asOf: today(), ...monthView(uid, month), upcoming: upcoming(uid, 30), pots: [...pots(uid, 'pocket'), ...pots(uid, 'saving')].map((p) => ({ id: p.id, name: p.name, kind: p.kind })) });
  }
  const recBody = (b) => ({ ...b, cents: b.amount != null ? cents(b.amount) : undefined, potId: b.potId === undefined ? undefined : b.potId || null });
  if (path === '/api/recurring' && method === 'POST') return ok(addRecurring(uid, recBody(await readJson())), 201);
  if ((m = path.match(/^\/api\/recurring\/(\d+)$/))) {
    if (method === 'PATCH') return ok(updateRecurring(uid, Number(m[1]), recBody(await readJson())));
    if (method === 'DELETE') return deleteRecurring(uid, Number(m[1])) ? ok() : ok({ error: 'Non trovata' }, 404);
  }
  if ((m = path.match(/^\/api\/recurring\/(\d+)\/settle$/)) && method === 'POST') {
    const b = await readJson();
    return ok(settle(uid, Number(m[1]), !!b.paid, { due: b.due }));
  }

  // ───────── Recap annuale ─────────
  if (path === '/api/recap' && method === 'GET') {
    const y = Number(url.searchParams.get('year') || today().slice(0, 4));
    if (!(y >= 2000 && y <= 2100)) throw fail(400, 'Anno non valido');
    return ok(recap(uid, y));
  }

  return null;
}
