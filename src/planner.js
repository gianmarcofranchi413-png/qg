// To-do, lista della spesa, promemoria, impostazioni utente.
import { db } from './db.js';

export const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const insertId = (r) => Number(r.lastInsertRowid);

// --- to-do ---
export function addTodo(userId, text, due = null) {
  return insertId(db.prepare('INSERT INTO todos (user_id, text, due) VALUES (?, ?, ?)').run(userId, clean(text), due));
}

export function listTodos(userId, doneLimit = 10) {
  const open = db
    .prepare('SELECT id, text, due, event_key IS NOT NULL AS fromEvent FROM todos WHERE user_id = ? AND done_at IS NULL ORDER BY due IS NULL, due, event_key IS NULL, CASE WHEN event_key IS NOT NULL THEN text END, id')
    .all(userId);
  const done = db
    .prepare('SELECT id, text, due FROM todos WHERE user_id = ? AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT ?')
    .all(userId, doneLimit);
  return { open, done };
}

// restituisce la riga aggiornata (o undefined se non esiste)
export function setTodoDone(userId, id, done) {
  return db
    .prepare(`UPDATE todos SET done_at = CASE WHEN ? THEN unixepoch() ELSE NULL END
              WHERE id = ? AND user_id = ? RETURNING id, text`)
    .get(done ? 1 : 0, id, userId);
}

export const deleteTodo = (userId, id) =>
  db.prepare('DELETE FROM todos WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;

// --- lista della spesa ---
export function splitItems(raw) {
  return [...new Set(String(raw ?? '').split(/[,;\n]+/).map((s) => clean(s, 80)).filter(Boolean))].slice(0, 30);
}

// aggiunge gli articoli non già presenti (tra quelli ancora da prendere); restituisce { added, skipped }
export function addShopping(userId, items) {
  const have = new Set(
    db.prepare('SELECT text FROM shopping WHERE user_id = ? AND done_at IS NULL').all(userId).map((r) => r.text.toLowerCase())
  );
  const ins = db.prepare('INSERT INTO shopping (user_id, text) VALUES (?, ?)');
  const added = [];
  const skipped = [];
  for (const t of items) {
    if (have.has(t.toLowerCase())) skipped.push(t);
    else { ins.run(userId, t); have.add(t.toLowerCase()); added.push(t); }
  }
  return { added, skipped };
}

export function listShopping(userId) {
  const rows = db
    .prepare('SELECT id, text, done_at IS NOT NULL AS done FROM shopping WHERE user_id = ? ORDER BY done_at IS NOT NULL, id')
    .all(userId);
  return { open: rows.filter((r) => !r.done), done: rows.filter((r) => r.done).map((r) => ({ ...r, done: true })) };
}

export function setShoppingDone(userId, id, done) {
  return db
    .prepare(`UPDATE shopping SET done_at = CASE WHEN ? THEN unixepoch() ELSE NULL END
              WHERE id = ? AND user_id = ? RETURNING id, text`)
    .get(done ? 1 : 0, id, userId);
}

export const deleteShopping = (userId, id) =>
  db.prepare('DELETE FROM shopping WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;

export const clearBought = (userId) =>
  db.prepare('DELETE FROM shopping WHERE user_id = ? AND done_at IS NOT NULL').run(userId).changes;

// --- promemoria ---
export function addReminder(userId, text, atMs) {
  return insertId(db.prepare('INSERT INTO reminders (user_id, text, remind_at) VALUES (?, ?, ?)').run(userId, clean(text), atMs));
}

export const listReminders = (userId) =>
  db
    .prepare('SELECT id, text, remind_at FROM reminders WHERE user_id = ? AND sent_at IS NULL ORDER BY remind_at')
    .all(userId);

export const deleteReminder = (userId, id) =>
  db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ? AND sent_at IS NULL').run(id, userId).changes > 0;

export const dueReminders = (nowMs) =>
  db
    .prepare(
      `SELECT r.id, r.text, u.telegram_chat_id AS chat_id FROM reminders r JOIN users u ON u.id = r.user_id
       WHERE r.sent_at IS NULL AND r.remind_at <= ? AND u.telegram_chat_id IS NOT NULL ORDER BY r.remind_at`
    )
    .all(nowMs);

export const markReminderSent = (id) => db.prepare('UPDATE reminders SET sent_at = unixepoch() WHERE id = ?').run(id);

// --- impostazioni ---
const COLUMNS = {
  icalUrl: 'ical_url',
  briefingOn: 'briefing_on',
  briefingTime: 'briefing_time',
  eventReminderMin: 'event_reminder_min',
  lastBriefing: 'last_briefing',
};

export function getSettings(userId) {
  db.prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)').run(userId);
  const r = db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId);
  return {
    icalUrl: r.ical_url,
    briefingOn: !!r.briefing_on,
    briefingTime: r.briefing_time,
    eventReminderMin: r.event_reminder_min,
    lastBriefing: r.last_briefing,
  };
}

export function updateSettings(userId, patch) {
  getSettings(userId);
  const keys = Object.keys(patch).filter((k) => k in COLUMNS);
  if (!keys.length) return;
  const values = keys.map((k) => (typeof patch[k] === 'boolean' ? Number(patch[k]) : patch[k]));
  db.prepare(`UPDATE settings SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE user_id = ?`).run(...values, userId);
}

export const usersWithTelegram = () =>
  db.prepare('SELECT id, telegram_chat_id AS chat_id FROM users WHERE telegram_chat_id IS NOT NULL').all();

// --- notifiche già inviate (evita duplicati) ---
export const claimNotification = (userId, key) =>
  db.prepare('INSERT OR IGNORE INTO sent_notifications (user_id, key) VALUES (?, ?)').run(userId, key).changes > 0;

export const releaseNotification = (userId, key) =>
  db.prepare('DELETE FROM sent_notifications WHERE user_id = ? AND key = ?').run(userId, key);

export function purgeOld() {
  db.prepare('DELETE FROM sent_notifications WHERE sent_at < unixepoch() - 7 * 86400').run();
  db.prepare('DELETE FROM reminders WHERE sent_at IS NOT NULL AND sent_at < unixepoch() - 30 * 86400').run();
}
