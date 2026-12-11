// Pocket e Risparmi: soldi messi da parte, fuori dal disponibile.
//   disponibile = saldo di partenza + entrate − uscite − soldi nei pocket − soldi nei risparmi
//   patrimonio  = disponibile + pocket + risparmi (gli investimenti al valore stimato)
// Un pocket o un risparmio ha dei movimenti (+ versamento, − rientro o spesa): la loro somma è il "versato".
// I movimenti "start" sono soldi che avevi già da parte prima di usare l'app: entrano nel pocket/risparmio
// e nel patrimonio, ma non escono dal disponibile (non li avevi mai registrati come entrate).
// I risparmi possono avere delle posizioni (dove sono i soldi): conto deposito, ETF con ticker e quote…
import { db, addMonths, thisMonth, today, daysInMonth } from './db.js';
import { recordTransaction } from './categories.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
export const potKey = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 60);
const cleanName = (s, max = 60) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const KINDS = ['pocket', 'saving'];

// ───────── Profilo: saldo di partenza e preferenze dei messaggi ─────────
export function getProfile(userId) {
  db.prepare('INSERT OR IGNORE INTO profile (user_id) VALUES (?)').run(userId);
  return db.prepare('SELECT * FROM profile WHERE user_id = ?').get(userId);
}
export function updateProfile(userId, patch) {
  getProfile(userId);
  const cols = { opening_cents: patch.openingCents, evening_on: patch.eveningOn == null ? undefined : patch.eveningOn ? 1 : 0, last_evening: patch.lastEvening, last_weekly: patch.lastWeekly, last_prices: patch.lastPrices };
  for (const [k, v] of Object.entries(cols)) if (v !== undefined) db.prepare(`UPDATE profile SET ${k} = ? WHERE user_id = ?`).run(v, userId);
}

// ───────── Pocket e sottosezioni dei risparmi ─────────
// Le sezioni fisse si riconoscono dal ruolo, non dal nome: rinominarle non deve crearne un'altra.
export function ensureSavings(userId) {
  const fixed = [['emergency', "Conto d'emergenza", 'emergenza', 0], ['invest', 'Investimenti', 'investimenti', 1]];
  for (const [role, name, key, pos] of fixed) {
    const list = db.prepare("SELECT id FROM pots WHERE user_id = ? AND kind = 'saving' AND role = ? ORDER BY id").all(userId, role);
    if (!list.length) {
      const free = !db.prepare("SELECT 1 FROM pots WHERE user_id = ? AND kind = 'saving' AND key = ?").get(userId, key);
      db.prepare("INSERT INTO pots (user_id, kind, role, name, key, position) VALUES (?, 'saving', ?, ?, ?, ?)").run(userId, role, name, free ? key : `${key}${role}`, pos);
      continue;
    }
    // doppioni creati per errore in passato: via quelli vuoti (senza movimenti, posizioni né scadenze)
    for (const { id } of list.slice(1)) {
      const used = db.prepare('SELECT 1 FROM pot_moves WHERE pot_id = ? UNION ALL SELECT 1 FROM holdings WHERE pot_id = ? UNION ALL SELECT 1 FROM recurring WHERE pot_id = ? LIMIT 1').get(id, id, id);
      if (!used) db.prepare('DELETE FROM pots WHERE id = ?').run(id);
    }
  }
}

const potRow = (userId, id) => {
  const p = db.prepare('SELECT * FROM pots WHERE id = ? AND user_id = ?').get(id, userId);
  if (!p) throw fail(404, 'Non trovato');
  return p;
};

export function createPot(userId, { kind, name, goal }) {
  if (!KINDS.includes(kind)) throw fail(400, 'Tipo non valido');
  const n = cap(cleanName(name));
  if (!n) throw fail(400, 'Scrivi il nome');
  const key = potKey(n);
  if (db.prepare('SELECT 1 FROM pots WHERE user_id = ? AND kind = ? AND key = ?').get(userId, kind, key)) throw fail(409, `Esiste già "${n}"`);
  if (goal != null && !(Number.isInteger(goal) && goal > 0)) throw fail(400, 'Obiettivo non valido');
  const pos = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM pots WHERE user_id = ? AND kind = ?').get(userId, kind).p;
  const id = Number(db.prepare('INSERT INTO pots (user_id, kind, name, key, goal_cents, position) VALUES (?, ?, ?, ?, ?, ?)').run(userId, kind, n, key, goal ?? null, pos).lastInsertRowid);
  return potRow(userId, id);
}

export function updatePot(userId, id, { name, goal }) {
  const p = potRow(userId, id);
  if (name != null) {
    const n = cap(cleanName(name));
    if (!n) throw fail(400, 'Scrivi il nome');
    const clash = db.prepare('SELECT id FROM pots WHERE user_id = ? AND kind = ? AND key = ? AND id != ?').get(userId, p.kind, potKey(n), id);
    if (clash) throw fail(409, `Esiste già "${n}"`);
    db.prepare('UPDATE pots SET name = ?, key = ? WHERE id = ?').run(n, potKey(n), id);
  }
  if (goal !== undefined) {
    if (goal != null && !(Number.isInteger(goal) && goal > 0)) throw fail(400, 'Obiettivo non valido');
    db.prepare('UPDATE pots SET goal_cents = ?, reached_at = NULL WHERE id = ?').run(goal, id);
    checkReached(userId, id);
  }
}

/** Elimina un pocket o una sottosezione: i soldi rimasti tornano al disponibile. */
export function deletePot(userId, id) {
  const p = potRow(userId, id);
  if (p.role) throw fail(400, `"${p.name}" è una sezione fissa dei risparmi e non si può eliminare`);
  db.prepare('DELETE FROM pots WHERE id = ?').run(id);
}

const balanceOf = (potId) => db.prepare('SELECT COALESCE(SUM(cents), 0) AS b FROM pot_moves WHERE pot_id = ?').get(potId).b;

// ───────── Posizioni (dove sono i soldi dei risparmi) ─────────
function holdingValue(h, versato) {
  if (h.ticker && h.units > 0 && h.price_cents != null && !(h.manual_at && h.manual_at > (h.price_at ?? 0))) return Math.round(h.units * h.price_cents);
  if (h.manual_cents != null) return h.manual_cents;
  return versato;
}

export function findHolding(userId, potId, text) {
  const key = potKey(text);
  if (!key) return null;
  return db.prepare('SELECT * FROM holdings WHERE user_id = ? AND pot_id = ? AND (key = ? OR lower(ticker) = ? OR lower(replace(ticker, \'.\', \'\')) = ? OR lower(substr(ticker, 1, instr(ticker || \'.\', \'.\') - 1)) = ?)')
    .get(userId, potId, key, key, key, key);
}

export function addHolding(userId, potId, { name, place = '', ticker = null }) {
  potRow(userId, potId);
  const n = cleanName(name, 80);
  if (!n) throw fail(400, 'Scrivi il nome della posizione');
  const key = potKey(n);
  const found = db.prepare('SELECT * FROM holdings WHERE pot_id = ? AND key = ?').get(potId, key);
  if (found) return found;
  const id = Number(db.prepare('INSERT INTO holdings (user_id, pot_id, name, key, place, ticker) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, potId, n, key, cleanName(place, 80), ticker ? String(ticker).toUpperCase().slice(0, 20) : null).lastInsertRowid);
  return db.prepare('SELECT * FROM holdings WHERE id = ?').get(id);
}

export function updateHolding(userId, id, patch) {
  const h = db.prepare('SELECT * FROM holdings WHERE id = ? AND user_id = ?').get(id, userId);
  if (!h) throw fail(404, 'Posizione non trovata');
  if (patch.name != null) { const n = cleanName(patch.name, 80); if (!n) throw fail(400, 'Scrivi il nome'); db.prepare('UPDATE holdings SET name = ?, key = ? WHERE id = ?').run(n, potKey(n), id); }
  if (patch.place != null) db.prepare('UPDATE holdings SET place = ? WHERE id = ?').run(cleanName(patch.place, 80), id);
  if (patch.ticker !== undefined) db.prepare('UPDATE holdings SET ticker = ?, price_cents = NULL, price_at = NULL WHERE id = ?').run(patch.ticker ? String(patch.ticker).toUpperCase().trim().slice(0, 20) : null, id);
  if (patch.units != null) { if (!(patch.units >= 0)) throw fail(400, 'Quote non valide'); db.prepare('UPDATE holdings SET units = ? WHERE id = ?').run(patch.units, id); }
  if (patch.manualCents !== undefined) db.prepare('UPDATE holdings SET manual_cents = ?, manual_at = ? WHERE id = ?').run(patch.manualCents, patch.manualCents == null ? null : Date.now(), id);
  return db.prepare('SELECT * FROM holdings WHERE id = ?').get(id);
}

export function deleteHolding(userId, id) {
  return db.prepare('DELETE FROM holdings WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

// ───────── Movimenti ─────────
function addMove(userId, potId, cents, kind, { note = '', date = today(), holdingId = null, transactionId = null, units = null } = {}) {
  db.prepare('INSERT INTO pot_moves (user_id, pot_id, holding_id, cents, units, kind, note, date, transaction_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId, potId, holdingId, cents, units, kind, cleanName(note, 120), date, transactionId);
}

const LEVELS = [25, 50, 75, 100];
const levelOf = (bal, goal) => (goal ? LEVELS.filter((t) => bal >= (goal * t) / 100).length : 0);
function checkReached(userId, potId) {
  const p = potRow(userId, potId);
  if (p.goal_cents && !p.reached_at && balanceOf(potId) >= p.goal_cents) db.prepare('UPDATE pots SET reached_at = ? WHERE id = ?').run(today(), potId);
}

/** Dal disponibile non si può togliere più di quanto c'è: di solito sono soldi che avevi già da parte. */
function notMoreThanAvailable(userId, cents) {
  const av = wealth(userId).available;
  if (cents > av) throw fail(400, `Nel disponibile ci sono solo ${(Math.max(0, av) / 100).toFixed(2).replace('.', ',')} €. Se sono soldi che avevi già da parte, scegli "Li avevo già da parte" (dal bot aggiungi "già"). Se invece sono sul conto, aggiorna il saldo in Impostazioni.`);
}

/** Versa nel pocket/risparmio dal disponibile. → { pot, balance, crossed: [25, 50…] soglie superate adesso } */
export function deposit(userId, potId, cents, opts = {}) {
  const p = potRow(userId, potId);
  if (!(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Importo non valido');
  if (!opts.existing) notMoreThanAvailable(userId, cents);
  const before = balanceOf(potId);
  const holdingId = opts.holding ? addHolding(userId, potId, { name: opts.holding }).id : opts.holdingId ?? null;
  addMove(userId, potId, cents, opts.existing ? 'start' : 'deposit', { ...opts, holdingId });
  checkReached(userId, potId);
  const after = before + cents;
  const crossed = p.goal_cents ? LEVELS.filter((t) => before < (p.goal_cents * t) / 100 && after >= (p.goal_cents * t) / 100) : [];
  return { pot: p, balance: after, crossed };
}

/** Riporta soldi al disponibile, senza creare una spesa. */
export function withdrawBack(userId, potId, cents, opts = {}) {
  const p = potRow(userId, potId);
  if (!(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Importo non valido');
  if (cents > balanceOf(potId)) throw fail(400, `In "${p.name}" ci sono solo ${(balanceOf(potId) / 100).toFixed(2).replace('.', ',')} €`);
  addMove(userId, potId, -cents, 'back', opts);
  return { pot: p, balance: balanceOf(potId) };
}

/** Spesa pagata con i soldi del pocket/risparmio: diventa un'uscita (con la sua categoria) e esce dal pocket. */
export function spendFrom(userId, potId, cents, place, { date = today(), source = 'web', tag = null } = {}) {
  const p = potRow(userId, potId);
  if (!(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Importo non valido');
  if (cents > balanceOf(potId)) throw fail(400, `In "${p.name}" ci sono solo ${(balanceOf(potId) / 100).toFixed(2).replace('.', ',')} €`);
  const r = recordTransaction(userId, { type: 'out', cents, description: cleanName(place, 200) || p.name, tag, date, source });
  addMove(userId, potId, -cents, 'spend', { note: place, date, transactionId: r.id });
  return { pot: p, balance: balanceOf(potId), tx: r };
}

/** Sposta soldi tra disponibile (null), pocket e risparmi. Non crea né entrate né spese. */
export function transfer(userId, fromId, toId, cents, date = today()) {
  if (!(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Importo non valido');
  if (fromId === toId) throw fail(400, 'Scegli due posti diversi');
  const from = fromId ? potRow(userId, fromId) : null;
  const to = toId ? potRow(userId, toId) : null;
  if (from && cents > balanceOf(fromId)) throw fail(400, `In "${from.name}" non ci sono abbastanza soldi`);
  if (!from) notMoreThanAvailable(userId, cents);
  db.exec('BEGIN');
  try {
    if (from) addMove(userId, fromId, -cents, 'move', { note: to ? `verso ${to.name}` : 'verso il disponibile', date });
    if (to) addMove(userId, toId, cents, 'move', { note: from ? `da ${from.name}` : 'dal disponibile', date });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (to) checkReached(userId, toId);
  return { from, to };
}

/** Compra quote: versa nel pocket investimenti e aggiunge le quote alla posizione.
 *  existing = quote che avevi già prima: non escono dal disponibile. */
export function buy(userId, potId, holdingId, units, cents, date = today(), { existing = false } = {}) {
  if (!(units > 0)) throw fail(400, 'Quote non valide');
  if (!(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Importo non valido');
  if (!existing) notMoreThanAvailable(userId, cents);
  db.prepare('UPDATE holdings SET units = units + ? WHERE id = ? AND user_id = ?').run(units, holdingId, userId);
  addMove(userId, potId, cents, existing ? 'start' : 'buy', { holdingId, date, units, note: `${String(units).replace('.', ',')} quote${existing ? ' che avevi già' : ''}` });
}
/** Vende quote: i soldi incassati tornano al disponibile. */
export function sell(userId, potId, holdingId, units, cents, date = today()) {
  const h = db.prepare('SELECT * FROM holdings WHERE id = ? AND user_id = ?').get(holdingId, userId);
  if (!h) throw fail(404, 'Posizione non trovata');
  if (!(units > 0) || units > h.units + 1e-9) throw fail(400, `Hai solo ${String(h.units).replace('.', ',')} quote di ${h.name}`);
  if (!(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Importo non valido');
  db.prepare('UPDATE holdings SET units = max(0, units - ?) WHERE id = ?').run(units, holdingId);
  addMove(userId, potId, -cents, 'sell', { holdingId, date, units: -units, note: `${String(units).replace('.', ',')} quote` });
}

export function deleteMove(userId, id) {
  const m = db.prepare('SELECT * FROM pot_moves WHERE id = ? AND user_id = ?').get(id, userId);
  if (!m) throw fail(404, 'Movimento non trovato');
  if (m.transaction_id) throw fail(400, 'È una spesa: eliminala da Entrate e uscite');
  if (m.units && m.holding_id) db.prepare('UPDATE holdings SET units = max(0, units - ?) WHERE id = ?').run(m.units, m.holding_id);
  db.prepare('DELETE FROM pot_moves WHERE id = ?').run(id);
}

// ───────── Viste ─────────
function holdingsOf(potId) {
  const versati = new Map(db.prepare('SELECT holding_id, SUM(cents) AS v FROM pot_moves WHERE pot_id = ? AND holding_id IS NOT NULL GROUP BY holding_id').all(potId).map((r) => [r.holding_id, r.v]));
  return db.prepare('SELECT * FROM holdings WHERE pot_id = ? ORDER BY id').all(potId).map((h) => {
    const versato = versati.get(h.id) ?? 0;
    const value = holdingValue(h, versato);
    const week = db.prepare('SELECT value_cents FROM price_history WHERE holding_id = ? AND date < ? ORDER BY date DESC LIMIT 1').get(h.id, today());
    return {
      id: h.id, name: h.name, place: h.place, ticker: h.ticker, units: h.units, priceCents: h.price_cents, priceAt: h.price_at,
      manualCents: h.manual_cents, versato, value, gain: value - versato, prevValue: week?.value_cents ?? null,
      history: db.prepare('SELECT date, value_cents AS value FROM price_history WHERE holding_id = ? ORDER BY date DESC LIMIT 12').all(h.id).reverse(),
    };
  });
}

function potView(p) {
  const versato = balanceOf(p.id);
  const holdings = p.kind === 'saving' ? holdingsOf(p.id) : [];
  const inHoldings = holdings.reduce((a, h) => a + h.versato, 0);
  const value = holdings.reduce((a, h) => a + h.value, 0) + (versato - inHoldings);
  return {
    id: p.id, kind: p.kind, role: p.role, name: p.name, goal: p.goal_cents, reachedAt: p.reached_at,
    balance: versato, value, gain: value - versato, level: levelOf(versato, p.goal_cents), holdings,
    moves: db.prepare('SELECT id, cents, kind, note, date, transaction_id AS tx FROM pot_moves WHERE pot_id = ? ORDER BY date DESC, id DESC LIMIT 8').all(p.id),
  };
}

export function pots(userId, kind) {
  if (kind === 'saving') ensureSavings(userId);
  return db.prepare('SELECT * FROM pots WHERE user_id = ? AND kind = ? AND archived_at IS NULL ORDER BY position, id').all(userId, kind).map(potView);
}

export function findPot(userId, kind, text) {
  if (kind === 'saving') ensureSavings(userId);
  const key = potKey(text);
  if (!key) return null;
  const rows = db.prepare('SELECT * FROM pots WHERE user_id = ? AND kind = ? AND archived_at IS NULL').all(userId, kind);
  return rows.find((p) => p.key === key) ?? rows.find((p) => p.key.startsWith(key) || key.startsWith(p.key)) ?? null;
}

/** Spesa media mensile degli ultimi 6 mesi chiusi (per il suggerimento "6 mesi di spese"). */
export function avgMonthlyExpense(userId) {
  const end = addMonths(thisMonth(), -1);
  const start = addMonths(thisMonth(), -6);
  const r = db.prepare(
    `SELECT COUNT(DISTINCT substr(date, 1, 7)) AS n, COALESCE(SUM(amount_cents), 0) AS t FROM transactions
     WHERE user_id = ? AND type = 'out' AND substr(date, 1, 7) BETWEEN ? AND ?`
  ).get(userId, start, end);
  return r.n ? Math.round(r.t / r.n) : 0;
}

/** Disponibile, pocket, risparmi e patrimonio di adesso. */
export function wealth(userId) {
  const prof = getProfile(userId);
  const t = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN type = 'in' THEN amount_cents ELSE -amount_cents END), 0) AS net FROM transactions WHERE user_id = ?`
  ).get(userId).net;
  const pk = pots(userId, 'pocket');
  const sv = pots(userId, 'saving');
  const pocket = pk.reduce((a, p) => a + p.balance, 0);
  const savingsBook = sv.reduce((a, p) => a + p.balance, 0);
  const savings = sv.reduce((a, p) => a + p.value, 0);
  const available = prof.opening_cents + t + startTotal(userId) - pocket - savingsBook;
  return { opening: prof.opening_cents, available, pocket, savings, savingsBook, total: available + pocket + savings, pockets: pk, savingPots: sv };
}

/** Soldi che avevi già da parte, registrati nei pocket/risparmi (fino alla data `until` inclusa). */
const startTotal = (userId, until = '9999-12-31') => db.prepare(
  "SELECT COALESCE(SUM(cents), 0) AS s FROM pot_moves WHERE user_id = ? AND kind = 'start' AND date <= ?"
).get(userId, until).s;

/** Patrimonio a fine mese negli ultimi 12 mesi (investimenti al versato; l'ultimo punto al valore stimato). */
export function wealthSeries(userId, months = 12) {
  const prof = getProfile(userId);
  const end = thisMonth();
  const list = Array.from({ length: months }, (_, i) => addMonths(end, i - months + 1));
  const before = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN type = 'in' THEN amount_cents ELSE -amount_cents END), 0) AS net FROM transactions WHERE user_id = ? AND date < ?`
  ).get(userId, `${list[0]}-01`).net;
  const per = new Map(db.prepare(
    `SELECT substr(date, 1, 7) AS m, SUM(CASE WHEN type = 'in' THEN amount_cents ELSE -amount_cents END) AS net FROM transactions
     WHERE user_id = ? AND date >= ? GROUP BY m`
  ).all(userId, `${list[0]}-01`).map((r) => [r.m, r.net]));
  let acc = prof.opening_cents + before;
  const series = list.map((m) => { acc += per.get(m) ?? 0; return { month: m, total: acc + startTotal(userId, `${m}-31`) }; });
  const w = wealth(userId);
  series[series.length - 1].total = w.total;
  return series;
}

/** Imposta il saldo di partenza a partire da quanto hai oggi di disponibile. */
export function setAvailableNow(userId, cents) {
  if (!Number.isInteger(cents)) throw fail(400, 'Importo non valido');
  const w = wealth(userId);
  updateProfile(userId, { openingCents: w.opening + (cents - w.available) });
  return wealth(userId);
}

export const daysLeftInMonth = () => daysInMonth(thisMonth()) - Number(today().slice(8));
