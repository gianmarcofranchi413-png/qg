// Scadenze e spese ricorrenti: bollette, abbonamenti, rate, versamenti in un pocket o nei risparmi.
// Il giorno stabilito il bot chiede "Hai pagato?" con ✅/❌: si registra solo quando confermi.
import { db, today, daysInMonth } from './db.js';
import { recordTransaction } from './categories.js';
import { deposit } from './money.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const UNITS = ['week', 'month', 'year'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, '0');

/** Prossima data dopo `date`: le settimane contano 7 giorni, mesi e anni tengono il giorno scelto. */
export function advance(date, every, unit, anchorDay) {
  let [y, m, d] = date.split('-').map(Number);
  if (unit === 'week') {
    const t = new Date(Date.UTC(y, m - 1, d + 7 * every));
    return t.toISOString().slice(0, 10);
  }
  m += unit === 'year' ? 12 * every : every;
  y += Math.floor((m - 1) / 12);
  m = ((m - 1) % 12) + 1;
  const last = daysInMonth(`${y}-${pad(m)}`);
  return `${y}-${pad(m)}-${pad(Math.min(anchorDay ?? d, last))}`;
}

function validate(b, partial = false) {
  const out = {};
  if (!partial || b.name != null) {
    const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) throw fail(400, 'Scrivi il nome della scadenza');
    out.name = name;
  }
  if (!partial || b.cents != null) {
    if (!(Number.isInteger(b.cents) && b.cents > 0)) throw fail(400, 'Importo non valido');
    out.cents = b.cents;
  }
  if (!partial || b.every != null) {
    const every = Number(b.every ?? 1);
    if (!(Number.isInteger(every) && every >= 1 && every <= 24)) throw fail(400, 'Frequenza non valida');
    out.every = every;
  }
  if (!partial || b.unit != null) {
    if (!UNITS.includes(b.unit)) throw fail(400, 'Frequenza non valida');
    out.unit = b.unit;
  }
  if (!partial || b.nextDate != null) {
    if (!DATE.test(String(b.nextDate)) || Number.isNaN(Date.parse(b.nextDate))) throw fail(400, 'Data non valida');
    out.next_date = b.nextDate;
    out.anchor_day = Number(b.nextDate.slice(8));
  }
  if (b.place != null) out.place = String(b.place).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (b.potId !== undefined) out.pot_id = b.potId ? Number(b.potId) : null;
  return out;
}

export function addRecurring(userId, b) {
  const v = validate(b);
  if (v.pot_id && !db.prepare('SELECT 1 FROM pots WHERE id = ? AND user_id = ?').get(v.pot_id, userId)) throw fail(400, 'Pocket o risparmio non valido');
  const id = Number(db.prepare(
    'INSERT INTO recurring (user_id, name, cents, every, unit, next_date, anchor_day, place, pot_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, v.name, v.cents, v.every, v.unit, v.next_date, v.anchor_day, v.place ?? v.name, v.pot_id ?? null).lastInsertRowid);
  return getRecurring(userId, id);
}

export function updateRecurring(userId, id, b) {
  getRecurring(userId, id);
  const v = validate(b, true);
  for (const [k, val] of Object.entries(v)) db.prepare(`UPDATE recurring SET ${k} = ? WHERE id = ?`).run(val, id);
  return getRecurring(userId, id);
}

export const deleteRecurring = (userId, id) => db.prepare('DELETE FROM recurring WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;

export function getRecurring(userId, id) {
  const r = db.prepare(
    `SELECT r.*, p.name AS pot_name FROM recurring r LEFT JOIN pots p ON p.id = r.pot_id WHERE r.id = ? AND r.user_id = ?`
  ).get(id, userId);
  if (!r) throw fail(404, 'Scadenza non trovata');
  return r;
}

const view = (r) => ({
  id: r.id, name: r.name, cents: r.cents, every: r.every, unit: r.unit, nextDate: r.next_date, anchorDay: r.anchor_day,
  place: r.place, potId: r.pot_id, potName: r.pot_name ?? null, active: !!r.active,
  monthly: Math.round(r.unit === 'week' ? (r.cents * 52) / 12 / r.every : r.unit === 'month' ? r.cents / r.every : r.cents / 12 / r.every),
});

/**
 * Scadenze del mese: quelle già segnate (pagate o saltate) e quelle ancora da pagare.
 * → { items: [{ ...ricorrente, due, status: 'paid' | 'skipped' | 'open' | 'late' }], totals: { due, paid, open }, all }
 */
export function monthView(userId, month, base = today()) {
  const recs = db.prepare(
    'SELECT r.*, p.name AS pot_name FROM recurring r LEFT JOIN pots p ON p.id = r.pot_id WHERE r.user_id = ? ORDER BY r.next_date, r.name'
  ).all(userId);
  const items = [];
  for (const r of recs) {
    for (const l of db.prepare('SELECT due_date, status FROM recurring_log WHERE recurring_id = ? AND substr(due_date, 1, 7) = ?').all(r.id, month))
      items.push({ ...view(r), due: l.due_date, status: l.status });
    if (!r.active) continue;
    let d = r.next_date;
    for (let i = 0; i < 60 && d.slice(0, 7) <= month; i++) {
      if (d.slice(0, 7) === month) items.push({ ...view(r), due: d, status: d < base ? 'late' : 'open' });
      d = advance(d, r.every, r.unit, r.anchor_day);
    }
  }
  items.sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
  const sum = (f) => items.filter(f).reduce((a, i) => a + i.cents, 0);
  return {
    items,
    totals: { due: sum((i) => i.status !== 'skipped'), paid: sum((i) => i.status === 'paid'), open: sum((i) => i.status === 'open' || i.status === 'late') },
    all: recs.map(view),
  };
}

/** Le prossime scadenze ancora da pagare (anche in ritardo), entro `days` giorni. */
export function upcoming(userId, days = 30, base = today()) {
  const limit = new Date(Date.parse(`${base}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return db.prepare(
    'SELECT r.*, p.name AS pot_name FROM recurring r LEFT JOIN pots p ON p.id = r.pot_id WHERE r.user_id = ? AND r.active = 1 AND r.next_date <= ? ORDER BY r.next_date'
  ).all(userId, limit).map((r) => ({ ...view(r), due: r.next_date, late: r.next_date < base }));
}

/** Scadenze arrivate (oggi o prima) e non ancora segnate: il bot chiede conferma. */
export const dueNow = (userId, base = today()) =>
  db.prepare('SELECT * FROM recurring WHERE user_id = ? AND active = 1 AND next_date <= ? ORDER BY next_date').all(userId, base);

/**
 * Segna pagata (registra l'uscita o il versamento) o saltata la scadenza `due` e passa alla successiva.
 * Solo la scadenza più vecchia ancora aperta si può segnare: così non si salta nulla.
 */
export function settle(userId, id, paid, { due, source = 'web', date = today() } = {}) {
  const r = getRecurring(userId, id);
  const when = due ?? r.next_date;
  if (when !== r.next_date) throw fail(409, 'Questa scadenza è già stata segnata');
  let txId = null;
  db.exec('BEGIN');
  try {
    if (paid) {
      if (r.pot_id) deposit(userId, r.pot_id, r.cents, { note: r.name, date });
      else txId = recordTransaction(userId, { type: 'out', cents: r.cents, description: r.place || r.name, date, source }).id;
    }
    db.prepare('INSERT OR REPLACE INTO recurring_log (recurring_id, due_date, status, transaction_id) VALUES (?, ?, ?, ?)').run(id, when, paid ? 'paid' : 'skipped', txId);
    db.prepare('UPDATE recurring SET next_date = ? WHERE id = ?').run(advance(when, r.every, r.unit, r.anchor_day), id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { recurring: r, due: when, paid, transactionId: txId };
}
