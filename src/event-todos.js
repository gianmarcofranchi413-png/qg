// Gli eventi del calendario di oggi diventano in automatico task del giorno.
//   · tutti gli eventi, anche di giornata intera; il testo ha l'orario davanti ("10:30 Dentista")
//   · se l'evento cambia nome o orario la task si aggiorna; se viene spostato o cancellato la task di oggi sparisce
//   · se non la spunti resta tra le task come scaduta (non si tocca più dopo la sua giornata)
//   · se elimini a mano la task di un evento non viene ricreata
import { calendarSource, userEvents } from './agenda.js';
import { overlaps } from './calendar.js';
import { db } from './db.js';
import { claimNotification } from './planner.js';
import { dayRange, localParts, today } from './time.js';

const EVERY_MS = 2 * 60_000;           // al massimo una lettura del calendario ogni 2 minuti per utente
const lastSync = new Map();             // userId → ms dell'ultima sincronizzazione riuscita
const deletedKey = (key) => `evtodo-del:${key}`;

export const eventTodoText = (ev, dayStart) =>
  (ev.allDay || ev.start < dayStart ? ev.title : `${localParts(ev.start).time} ${ev.title}`).replace(/\s+/g, ' ').trim().slice(0, 200);

/** Allinea le task di oggi agli eventi di oggi. → numero di eventi, oppure null se non c'è calendario o non si legge. */
export async function syncEventTodos(userId, { nowMs = Date.now(), force = false, events: given = null } = {}) {
  if (!given && !calendarSource(userId)) return null;
  if (!force && nowMs - (lastSync.get(userId) ?? 0) < EVERY_MS) return null;
  const date = today(nowMs);
  const [s, e] = dayRange(date);
  let events;
  try { events = given ?? await userEvents(userId, s, e); }
  catch { return null; }                // calendario non raggiungibile: non tocco niente
  lastSync.set(userId, nowMs);

  const wanted = new Map();
  for (const ev of events) {
    if (!overlaps(ev.start, ev.end, s, e)) continue;
    wanted.set(`${ev.uid}|${date}`, eventTodoText(ev, s));
  }

  const rows = db.prepare('SELECT id, event_key, text, done_at FROM todos WHERE user_id = ? AND event_date = ?').all(userId, date);
  const have = new Map(rows.map((r) => [r.event_key, r]));
  const deleted = (key) => !!db.prepare('SELECT 1 FROM sent_notifications WHERE user_id = ? AND key = ?').get(userId, deletedKey(key));

  db.exec('BEGIN');
  try {
    for (const [key, text] of wanted) {
      const row = have.get(key);
      if (row) { if (!row.done_at && row.text !== text) db.prepare('UPDATE todos SET text = ? WHERE id = ?').run(text, row.id); }
      else if (!deleted(key)) db.prepare('INSERT INTO todos (user_id, text, due, event_key, event_date) VALUES (?, ?, ?, ?, ?)').run(userId, text, date, key, date);
    }
    // eventi spostati o cancellati: via la task di oggi, se non l'hai già fatta
    for (const r of rows) if (!wanted.has(r.event_key) && !r.done_at) db.prepare('DELETE FROM todos WHERE id = ?').run(r.id);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return wanted.size;
}

/** Quando elimini a mano la task di un evento, la ricordo per non ricrearla. */
export function rememberDeletedEventTodo(userId, todoId) {
  const r = db.prepare('SELECT event_key FROM todos WHERE id = ? AND user_id = ?').get(todoId, userId);
  if (r?.event_key) claimNotification(userId, deletedKey(r.event_key));
}
