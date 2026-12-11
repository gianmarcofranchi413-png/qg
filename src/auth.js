import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { db } from './db.js';

const SESSION_DAYS = 14;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

// hash fittizio per tenere costante il tempo di risposta quando l'utente non esiste
const DUMMY = hashPassword('dummy-password');

export function createUser(username, password) {
  db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, hashPassword(password));
}

export function setPassword(username, password) {
  const r = db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(hashPassword(password), username);
  if (r.changes) db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(username);
  return r.changes > 0;
}

export function checkLogin(username, password) {
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username));
  const ok = verifyPassword(String(password), u ? u.password_hash : DUMMY);
  return u && ok ? u : null;
}

export function createSession(userId) {
  const token = randomBytes(32).toString('hex');
  const expires = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  db.prepare('DELETE FROM sessions WHERE expires_at < unixepoch()').run();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), userId, expires);
  return { token, maxAge: SESSION_DAYS * 86400 };
}

export function userFromToken(token) {
  if (!token) return null;
  return (
    db
      .prepare(
        `SELECT u.id, u.username, u.telegram_chat_id FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > unixepoch()`
      )
      .get(sha(token)) ?? null
  );
}

export function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

// --- collegamento Telegram: codice monouso valido 10 minuti ---
export function makeLinkCode(userId) {
  const code = randomBytes(4).toString('hex').toUpperCase();
  db.prepare('UPDATE users SET link_code = ?, link_code_expires = unixepoch() + 600 WHERE id = ?').run(code, userId);
  return code;
}

export function linkTelegram(code, chatId) {
  const u = db
    .prepare('SELECT id, username FROM users WHERE link_code = ? AND link_code_expires > unixepoch()')
    .get(String(code).toUpperCase());
  if (!u) return null;
  db.prepare('UPDATE users SET telegram_chat_id = NULL WHERE telegram_chat_id = ?').run(String(chatId));
  db.prepare('UPDATE users SET telegram_chat_id = ?, link_code = NULL, link_code_expires = NULL WHERE id = ?').run(
    String(chatId),
    u.id
  );
  return u;
}

export function unlinkTelegram(userId) {
  db.prepare('UPDATE users SET telegram_chat_id = NULL WHERE id = ?').run(userId);
}

export function userByChat(chatId) {
  return db.prepare('SELECT id, username FROM users WHERE telegram_chat_id = ?').get(String(chatId)) ?? null;
}
