// Recap annuale: quanto è entrato e uscito, dove e in che categorie hai speso di più, confronto con l'anno prima.
import { db, placeTotals, today } from './db.js';

export function recap(userId, year) {
  const y = String(year);
  const from = `${y}-01-01`;
  const to = `${y}-12-31`;
  const prevY = String(Number(y) - 1);
  const totals = { income: 0, expense: 0 };
  for (const r of db.prepare(`SELECT type, SUM(amount_cents) AS t FROM transactions WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY type`).all(userId, from, to))
    totals[r.type === 'in' ? 'income' : 'expense'] = r.t;

  const months = Array.from({ length: 12 }, (_, i) => ({ month: `${y}-${String(i + 1).padStart(2, '0')}`, income: 0, expense: 0 }));
  for (const r of db.prepare(
    `SELECT CAST(substr(date, 6, 2) AS INTEGER) AS m, type, SUM(amount_cents) AS t FROM transactions
     WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY m, type`
  ).all(userId, from, to)) months[r.m - 1][r.type === 'in' ? 'income' : 'expense'] = r.t;

  const places = placeTotals(userId, from, to);
  const prevCats = new Map(db.prepare(
    `SELECT category, SUM(amount_cents) AS t FROM transactions WHERE user_id = ? AND type = 'out' AND date BETWEEN ? AND ? GROUP BY category`
  ).all(userId, `${prevY}-01-01`, `${prevY}-12-31`).map((r) => [r.category, r.t]));
  const cat = (type) => db.prepare(
    `SELECT category, SUM(amount_cents) AS total, COUNT(*) AS n FROM transactions WHERE user_id = ? AND type = ? AND date BETWEEN ? AND ?
     GROUP BY category ORDER BY total DESC`
  ).all(userId, type, from, to).map((c) => ({
    ...c, prev: type === 'out' ? prevCats.get(c.category) ?? 0 : null,
    places: places.filter((p) => p.type === type && p.category === c.category),
  }));

  const out = places.filter((p) => p.type === 'out');
  const biggest = db.prepare(
    `SELECT description, category, amount_cents AS cents, date FROM transactions WHERE user_id = ? AND type = 'out' AND date BETWEEN ? AND ?
     ORDER BY amount_cents DESC LIMIT 1`
  ).get(userId, from, to) ?? null;
  const priciest = months.reduce((a, m) => (m.expense > (a?.expense ?? 0) ? m : a), null);
  const first = db.prepare('SELECT MIN(substr(date, 1, 4)) AS y FROM transactions WHERE user_id = ?').get(userId).y;

  return {
    year: Number(y), asOf: today(), firstYear: first ? Number(first) : Number(y),
    totals: { ...totals, saved: totals.income - totals.expense },
    months,
    byCategory: cat('out'),
    incomeByCategory: cat('in'),
    placesByTotal: out.slice().sort((a, b) => b.total - a.total).slice(0, 15),
    placesByCount: out.slice().sort((a, b) => b.n - a.n || b.total - a.total).slice(0, 15),
    facts: {
      priciestMonth: priciest?.expense ? priciest : null,
      mostVisited: out.length ? out.slice().sort((a, b) => b.n - a.n)[0] : null,
      biggest,
    },
  };
}
