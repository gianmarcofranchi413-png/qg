// Messaggio della sera (21:00): to-do rimaste, spese di oggi. La domenica si aggiunge il recap della settimana
// con categorie, budget e andamento degli investimenti.
import { db } from './db.js';
import { formatEuro } from './parser.js';
import { listTodos } from './planner.js';
import { pots } from './money.js';
import { addDays, dowOf } from './time.js';

const sumOut = (userId, from, to) =>
  db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS t, COUNT(*) AS n FROM transactions WHERE user_id = ? AND type = 'out' AND date BETWEEN ? AND ?").get(userId, from, to);

export function buildEvening(userId, date) {
  const lines = ['🌙 Buonasera!'];
  const todo = listTodos(userId, 0).open.filter((t) => t.due && t.due <= date);
  if (todo.length) lines.push('', `📋 Ancora da fare (${todo.length}):`, ...todo.slice(0, 8).map((t) => `#${t.id} ${t.text}${t.due < date ? ' (in ritardo)' : ''}`), 'Segnale con /fatto N.');
  const day = sumOut(userId, date, date);
  lines.push('', day.n ? `💸 Oggi hai segnato ${day.n === 1 ? '1 spesa' : `${day.n} spese`} per ${formatEuro(day.t)}.` : '💸 Oggi nessuna spesa segnata.',
    'Hai segnato tutto? Se manca qualcosa scrivila adesso, es. "12 bar".');
  if (dowOf(date) === 0) lines.push('', weeklyRecap(userId, date));
  return lines.join('\n');
}

/** Recap della settimana appena finita (lunedì–domenica), confrontata con quella prima. */
export function weeklyRecap(userId, sunday) {
  const from = addDays(sunday, -6);
  const w = sumOut(userId, from, sunday);
  const prev = sumOut(userId, addDays(from, -7), addDays(sunday, -7));
  const lines = ['📊 Recap della settimana', `Uscite: ${formatEuro(w.t)}${prev.t ? ` (${w.t >= prev.t ? '+' : '−'}${Math.abs(Math.round(((w.t - prev.t) / prev.t) * 100))}% sulla settimana prima)` : ''}`];
  const cats = db.prepare(
    `SELECT category, SUM(amount_cents) AS t FROM transactions WHERE user_id = ? AND type = 'out' AND date BETWEEN ? AND ? GROUP BY category ORDER BY t DESC LIMIT 3`
  ).all(userId, from, sunday);
  if (cats.length) lines.push(`Dove: ${cats.map((c) => `${c.category} ${formatEuro(c.t)}`).join(', ')}`);
  const month = sunday.slice(0, 7);
  const budgets = db.prepare(
    `SELECT c.name, c.budget_cents AS b, COALESCE((SELECT SUM(amount_cents) FROM transactions t WHERE t.user_id = c.user_id AND t.type = 'out'
       AND t.category = c.name AND substr(t.date, 1, 7) = ?), 0) AS spent
     FROM categories c WHERE c.user_id = ? AND c.type = 'out' AND c.budget_cents IS NOT NULL`
  ).all(month, userId);
  if (budgets.length) lines.push('Budget del mese: ' + budgets.map((x) => `${x.name} ${Math.round((x.spent / x.b) * 100)}%${x.spent >= x.b ? ' 🔴' : x.spent >= x.b * 0.8 ? ' 🟡' : ''}`).join(', '));
  const inv = pots(userId, 'saving').find((p) => p.role === 'invest');
  if (inv?.holdings.length) {
    lines.push('', `📈 Investimenti: ${formatEuro(inv.value)} (versati ${formatEuro(inv.balance)}, ${inv.gain >= 0 ? '+' : '−'}${formatEuro(Math.abs(inv.gain))})`);
    for (const h of inv.holdings) {
      const wk = h.history.length >= 2 ? h.history.at(-1).value - h.history.at(-2).value : null;
      const pct = wk != null && h.history.at(-2).value ? ` (${wk >= 0 ? '+' : '−'}${Math.abs((wk / h.history.at(-2).value) * 100).toFixed(1).replace('.', ',')}% in settimana)` : '';
      lines.push(`• ${h.ticker || h.name}: ${formatEuro(h.value)}${pct}`);
    }
    lines.push('Stima da Yahoo Finance: il valore reale lo vedi dal broker.');
  }
  return lines.join('\n');
}
