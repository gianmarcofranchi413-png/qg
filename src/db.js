import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { TZ, today } from './time.js';

const file = process.env.DB_PATH || 'data/app.db';
if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });

export const db = new DatabaseSync(file);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    telegram_chat_id TEXT UNIQUE,
    link_code TEXT,
    link_code_expires INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('in','out')),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    category TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'web',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions(user_id, date);

  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    due TEXT,
    done_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_todos_user ON todos(user_id, done_at);
  CREATE TABLE IF NOT EXISTS shopping (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    done_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_shopping_user ON shopping(user_id, done_at);
  CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    remind_at INTEGER NOT NULL,          -- ms dall'epoch
    sent_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(sent_at, remind_at);
  CREATE TABLE IF NOT EXISTS settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    ical_url TEXT,
    briefing_on INTEGER NOT NULL DEFAULT 1,
    briefing_time TEXT NOT NULL DEFAULT '08:00',
    event_reminder_min INTEGER NOT NULL DEFAULT 30,
    last_briefing TEXT
  );
  CREATE TABLE IF NOT EXISTS google_accounts (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email TEXT,
    refresh_token TEXT NOT NULL,
    access_token TEXT,
    expires_at INTEGER NOT NULL DEFAULT 0,  -- ms dall'epoch
    broken INTEGER NOT NULL DEFAULT 0,      -- 1 = Google ha revocato l'accesso: serve ricollegare
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE IF NOT EXISTS sent_notifications (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    sent_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (user_id, key)
  );

  -- categorie e luoghi: ogni luogo (o fonte di entrata) appartiene a una categoria (vedi categories.js)
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('in','out')),
    name TEXT NOT NULL COLLATE NOCASE,
    budget_cents INTEGER,
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, type, name)
  );
  CREATE TABLE IF NOT EXISTS places (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('in','out')),
    key TEXT NOT NULL,                      -- nome in minuscolo, spazi normalizzati
    name TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,  -- NULL = da assegnare
    UNIQUE (user_id, type, key)
  );
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

  -- Pocket (breve termine) e Risparmi (lungo termine: emergenza, investimenti, altre sottosezioni). Vedi money.js
  CREATE TABLE IF NOT EXISTS pots (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('pocket','saving')),
    role TEXT,                              -- 'emergency' | 'invest' | NULL
    name TEXT NOT NULL,
    key TEXT NOT NULL,
    goal_cents INTEGER,
    position INTEGER NOT NULL DEFAULT 0,
    reached_at TEXT,
    archived_at INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE (user_id, kind, key)
  );
  -- dove sono i soldi di un risparmio: conto deposito, ETF (ticker + quote), ecc.
  CREATE TABLE IF NOT EXISTS holdings (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pot_id INTEGER NOT NULL REFERENCES pots(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    key TEXT NOT NULL,
    place TEXT NOT NULL DEFAULT '',        -- banca o broker
    ticker TEXT,                            -- simbolo Yahoo Finance (es. VWCE.DE)
    units REAL NOT NULL DEFAULT 0,
    price_cents INTEGER,                    -- ultimo prezzo in euro
    price_at INTEGER,                       -- ms
    manual_cents INTEGER,                   -- valore scritto a mano ("valore vwce 2350")
    manual_at INTEGER,
    UNIQUE (pot_id, key)
  );
  -- movimenti: + versamento, − rientro al disponibile o spesa. La somma è il "versato".
  CREATE TABLE IF NOT EXISTS pot_moves (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pot_id INTEGER NOT NULL REFERENCES pots(id) ON DELETE CASCADE,
    holding_id INTEGER REFERENCES holdings(id) ON DELETE SET NULL,
    cents INTEGER NOT NULL,
    units REAL,                             -- quote comprate (+) o vendute (−)
    kind TEXT NOT NULL,                     -- deposit | back | spend | move | buy | sell
    note TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    transaction_id INTEGER,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE INDEX IF NOT EXISTS idx_moves_pot ON pot_moves(pot_id);
  CREATE TABLE IF NOT EXISTS price_history (
    holding_id INTEGER NOT NULL REFERENCES holdings(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    price_cents INTEGER,
    value_cents INTEGER NOT NULL,
    PRIMARY KEY (holding_id, date)
  );
  CREATE TABLE IF NOT EXISTS profile (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    opening_cents INTEGER NOT NULL DEFAULT 0, -- saldo di partenza: disponibile = partenza + entrate − uscite − pocket − risparmi
    evening_on INTEGER NOT NULL DEFAULT 1,
    last_evening TEXT,
    last_weekly TEXT,
    last_prices TEXT
  );
  -- scadenze e spese ricorrenti (bollette, abbonamenti, rate, versamenti)
  CREATE TABLE IF NOT EXISTS recurring (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    cents INTEGER NOT NULL CHECK (cents > 0),
    every INTEGER NOT NULL DEFAULT 1,
    unit TEXT NOT NULL CHECK (unit IN ('week','month','year')),
    next_date TEXT NOT NULL,
    anchor_day INTEGER NOT NULL DEFAULT 1,  -- giorno del mese scelto (31 → ultimo giorno nei mesi corti)
    place TEXT NOT NULL DEFAULT '',         -- luogo dell'uscita (decide la categoria)
    pot_id INTEGER REFERENCES pots(id) ON DELETE SET NULL, -- se è un versamento in un pocket o risparmio
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
  CREATE TABLE IF NOT EXISTS recurring_log (
    recurring_id INTEGER NOT NULL REFERENCES recurring(id) ON DELETE CASCADE,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('paid','skipped')),
    transaction_id INTEGER,
    at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (recurring_id, due_date)
  );
`);
// luogo dell'operazione (chiave di places); la descrizione resta il testo scritto
if (!db.prepare("SELECT 1 FROM pragma_table_info('transactions') WHERE name = 'place_key'").get()) {
  db.exec("ALTER TABLE transactions ADD COLUMN place_key TEXT NOT NULL DEFAULT ''");
}

// task create dagli eventi del calendario (vedi event-todos.js)
if (!db.prepare("SELECT 1 FROM pragma_table_info('todos') WHERE name = 'event_key'").get()) {
  db.exec('ALTER TABLE todos ADD COLUMN event_key TEXT');
  db.exec('ALTER TABLE todos ADD COLUMN event_date TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_todos_event ON todos(user_id, event_date)');
}

export { TZ, today };
export const thisMonth = () => today().slice(0, 7);

export function addMonths(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

export function addTransaction(userId, { type, cents, category, description, date, source, placeKey }) {
  const r = db
    .prepare(
      `INSERT INTO transactions (user_id, type, amount_cents, category, description, date, source, place_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(userId, type, cents, category, description ?? '', date || today(), source || 'web', placeKey ?? '');
  return Number(r.lastInsertRowid);
}

export function deleteTransaction(userId, id) {
  const ok = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
  // una spesa fatta da un pocket o da un risparmio: tolta la spesa, i soldi tornano lì
  if (ok) db.prepare('DELETE FROM pot_moves WHERE transaction_id = ? AND user_id = ?').run(id, userId);
  return ok;
}

export function lastTransactions(userId, limit = 5) {
  return db
    .prepare(
      `SELECT id, type, amount_cents, category, description, date FROM transactions
       WHERE user_id = ? ORDER BY id DESC LIMIT ?`
    )
    .all(userId, limit);
}

export function deleteLastTransaction(userId) {
  const row = db.prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId);
  if (row) deleteTransaction(userId, row.id);
  return row;
}

export function monthTotals(userId, month) {
  const rows = db
    .prepare(
      `SELECT type, COALESCE(SUM(amount_cents), 0) AS total FROM transactions
       WHERE user_id = ? AND substr(date, 1, 7) = ? GROUP BY type`
    )
    .all(userId, month);
  const t = { income: 0, expense: 0 };
  for (const r of rows) t[r.type === 'in' ? 'income' : 'expense'] = r.total;
  return { ...t, balance: t.income - t.expense };
}

export const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

// Finestra di 12 mesi che finisce nel mese corrente e contiene sempre il mese scelto
// con almeno 5 mesi di storia prima (servono alle sparkline).
export function monthWindow(month, now = thisMonth()) {
  const a = addMonths(now, -11);
  const b = addMonths(month, -5);
  const start = a < b ? a : b;
  return Array.from({ length: 12 }, (_, i) => addMonths(start, i));
}

export function summary(userId, month) {
  const asOf = today();
  const current = month === asOf.slice(0, 7);
  const prev = addMonths(month, -1);
  // un mese in corso si confronta con lo stesso tratto del mese prima, non con il mese intero
  const upto = current ? Math.min(Number(asOf.slice(8)), daysInMonth(prev)) : daysInMonth(prev);
  const pad = (n) => String(n).padStart(2, '0');

  const window = monthWindow(month);
  const series = new Map(window.map((m) => [m, { month: m, income: 0, expense: 0 }]));
  const rows = db
    .prepare(
      `SELECT substr(date, 1, 7) AS month, type, SUM(amount_cents) AS total FROM transactions
       WHERE user_id = ? AND substr(date, 1, 7) BETWEEN ? AND ? GROUP BY month, type`
    )
    .all(userId, window[0], window[11]);
  for (const r of rows) series.get(r.month)[r.type === 'in' ? 'income' : 'expense'] = r.total;

  const transactions = db
    .prepare(
      `SELECT id, type, amount_cents, category, description, date, source, place_key FROM transactions
       WHERE user_id = ? AND substr(date, 1, 7) = ? ORDER BY date DESC, id DESC`
    )
    .all(userId, month);

  // giorno per giorno: serve a calendario e ritmo di spesa
  const daily = Array.from({ length: daysInMonth(month) }, (_, i) => ({ day: i + 1, out: 0, in: 0, n: 0 }));
  for (const t of transactions) {
    const d = daily[Number(t.date.slice(8)) - 1];
    if (!d) continue;
    d[t.type] += t.amount_cents;
    d.n += 1;
  }
  const prevDaily = Array.from({ length: daysInMonth(prev) }, () => 0);
  for (const r of db
    .prepare(
      `SELECT CAST(substr(date, 9, 2) AS INTEGER) AS day, SUM(amount_cents) AS total FROM transactions
       WHERE user_id = ? AND type = 'out' AND substr(date, 1, 7) = ? GROUP BY day`
    )
    .all(userId, prev)) if (prevDaily[r.day - 1] !== undefined) prevDaily[r.day - 1] = r.total;

  // totali del mese di confronto (fino allo stesso giorno)
  const cmpRows = db
    .prepare(
      `SELECT type, category, SUM(amount_cents) AS total FROM transactions
       WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY type, category`
    )
    .all(userId, `${prev}-01`, `${prev}-${pad(upto)}`);
  const compare = { month: prev, upto, income: 0, expense: 0 };
  const prevByCat = new Map();
  for (const r of cmpRows) {
    compare[r.type === 'in' ? 'income' : 'expense'] += r.total;
    if (r.type === 'out') prevByCat.set(r.category, r.total);
  }

  // categorie di spesa: totale, confronto e andamento sugli ultimi 6 mesi
  const trendMonths = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5));
  const trendRows = db
    .prepare(
      `SELECT category, substr(date, 1, 7) AS month, SUM(amount_cents) AS total FROM transactions
       WHERE user_id = ? AND type = 'out' AND substr(date, 1, 7) BETWEEN ? AND ? GROUP BY category, month`
    )
    .all(userId, trendMonths[0], month);
  const trendBy = new Map();
  for (const r of trendRows) {
    if (!trendBy.has(r.category)) trendBy.set(r.category, Array(6).fill(0));
    trendBy.get(r.category)[trendMonths.indexOf(r.month)] = r.total;
  }
  const byCategory = db
    .prepare(
      `SELECT category, SUM(amount_cents) AS total, COUNT(*) AS n FROM transactions
       WHERE user_id = ? AND type = 'out' AND substr(date, 1, 7) = ?
       GROUP BY category ORDER BY total DESC`
    )
    .all(userId, month)
    .map((c) => ({ ...c, prev: prevByCat.get(c.category) ?? 0, trend: trendBy.get(c.category) ?? Array(6).fill(0) }));

  // dentro ogni categoria: dove (uscite) o da dove (entrate), con totale e numero di operazioni
  const placeRows = placeTotals(userId, `${month}-01`, `${month}-31`);
  const budgets = new Map(db.prepare("SELECT name, budget_cents FROM categories WHERE user_id = ? AND type = 'out'").all(userId).map((r) => [r.name.toLowerCase(), r.budget_cents]));
  for (const c of byCategory) {
    c.places = placeRows.filter((p) => p.type === 'out' && p.category === c.category);
    c.budget = budgets.get(String(c.category).toLowerCase()) ?? null;
  }
  const incomeByCategory = db
    .prepare(
      `SELECT category, SUM(amount_cents) AS total, COUNT(*) AS n FROM transactions
       WHERE user_id = ? AND type = 'in' AND substr(date, 1, 7) = ? GROUP BY category ORDER BY total DESC`
    )
    .all(userId, month)
    .map((c) => ({ ...c, places: placeRows.filter((p) => p.type === 'in' && p.category === c.category) }));
  const byPlace = placeRows.filter((p) => p.type === 'out').sort((a, b) => b.total - a.total);

  return {
    month,
    asOf,
    current,
    totals: monthTotals(userId, month),
    compare,
    months: [...series.values()],
    daily,
    prevDaily,
    byCategory,
    incomeByCategory,
    byPlace,
    transactions,
  };
}

/** Totali per luogo fra due date (incluse): [{ type, category, key, name, total, n }], i più alti prima. */
export function placeTotals(userId, from, to) {
  return db
    .prepare(
      `SELECT t.type, t.category, t.place_key AS key,
              COALESCE(p.name, MAX(t.description), '') AS name,
              SUM(t.amount_cents) AS total, COUNT(*) AS n
       FROM transactions t
       LEFT JOIN places p ON p.user_id = t.user_id AND p.type = t.type AND p.key = t.place_key AND t.place_key != ''
       WHERE t.user_id = ? AND t.date BETWEEN ? AND ?
       GROUP BY t.type, t.category, t.place_key ORDER BY total DESC`
    )
    .all(userId, from, to)
    .map((r) => ({ ...r, name: r.name || 'Senza luogo' }));
}

export function categories(userId) {
  return db
    .prepare('SELECT DISTINCT category FROM transactions WHERE user_id = ? ORDER BY category')
    .all(userId)
    .map((r) => r.category);
}
