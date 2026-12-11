// Categorie e luoghi. Ogni luogo (o fonte, per le entrate) appartiene a una categoria:
// "12 bar" → luogo "bar" → categoria "Uscite e svago". Le parole chiave di partenza sono
// luoghi già assegnati; un luogo nuovo prende la categoria di una parola che conosce
// ("bar rossi" → come "bar"), altrimenti resta da assegnare e il bot chiede dove metterlo.
import { db, addTransaction } from './db.js';

export const FALLBACK = { out: 'Altro', in: 'Altre entrate' };

export const DEFAULTS = {
  out: [
    ['Uscite e svago', ['bar', 'caffè', 'caffe', 'colazione', 'aperitivo', 'spritz', 'ristorante', 'pizzeria', 'pizza', 'pub', 'birra',
      'cena', 'pranzo', 'trattoria', 'osteria', 'sushi', 'kebab', 'gelato', 'gelateria', 'panino', 'cinema', 'teatro', 'concerto',
      'discoteca', 'serata', 'bowling', 'stadio']],
    ['Spesa', ['spesa', 'supermercato', 'esselunga', 'coop', 'conad', 'lidl', 'carrefour', 'eurospin', 'pam', 'despar', 'aldi', 'penny',
      'mercato', 'panetteria', 'panificio', 'macelleria', 'fruttivendolo', 'alimentari']],
    ['Macchina', ['benzina', 'carburante', 'diesel', 'gasolio', 'metano', 'gpl', 'bollo', 'autolavaggio', 'assicurazione auto', 'rca',
      'meccanico', 'tagliando', 'gomme', 'gommista', 'revisione', 'carrozziere', 'parcheggio', 'autostrada', 'pedaggio', 'telepass']],
    ['Trasporti', ['treno', 'trenitalia', 'italo', 'bus', 'autobus', 'metro', 'tram', 'taxi', 'uber', 'biglietto', 'monopattino', 'traghetto']],
    ['Casa', ['affitto', 'mutuo', 'bolletta', 'luce', 'gas', 'acqua', 'internet', 'condominio', 'tari', 'ikea', 'pulizie', 'ferramenta']],
    ['Salute', ['farmacia', 'medico', 'dentista', 'visita', 'medicine', 'analisi', 'ottico', 'fisioterapista', 'ospedale']],
    ['Abbonamenti', ['netflix', 'spotify', 'dazn', 'disney', 'prime', 'icloud', 'youtube', 'palestra', 'abbonamento']],
    ['Shopping', ['vestiti', 'scarpe', 'abbigliamento', 'amazon', 'zara', 'elettronica', 'mediaworld', 'profumeria', 'parrucchiere', 'barbiere']],
    ['Viaggi', ['hotel', 'albergo', 'volo', 'aereo', 'airbnb', 'booking', 'ryanair', 'vacanza']],
    ['Regali', ['regalo', 'regali']],
    [FALLBACK.out, []],
  ],
  in: [
    ['Stipendio', ['stipendio', 'paga', 'busta paga', 'tredicesima', 'quattordicesima']],
    ['Rimborsi', ['rimborso', 'rimborsi', 'restituzione']],
    ['Vendite', ['vendita', 'vinted', 'subito', 'ebay']],
    ['Regali ricevuti', ['regalo', 'regali', 'paghetta']],
    [FALLBACK.in, []],
  ],
};

const fail = (status, message) => Object.assign(new Error(message), { status });
const TYPES = ['in', 'out'];
const checkType = (t) => { if (!TYPES.includes(t)) throw fail(400, 'Tipo non valido'); return t; };

/** "  Bar  Rossi " → "bar rossi": maiuscole e spazi non contano. */
export const placeKey = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120);
const words = (k) => k.split(/[^\p{L}\p{N}']+/u).filter(Boolean);
const cleanName = (s, max = 40) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function ensureDefaults(userId) {
  if (db.prepare('SELECT 1 FROM categories WHERE user_id = ? LIMIT 1').get(userId)) return;
  const addCat = db.prepare('INSERT INTO categories (user_id, type, name, position) VALUES (?, ?, ?, ?)');
  const addPlace = db.prepare('INSERT OR IGNORE INTO places (user_id, type, key, name, category_id) VALUES (?, ?, ?, ?, ?)');
  for (const type of TYPES) {
    DEFAULTS[type].forEach(([name, keys], i) => {
      const id = Number(addCat.run(userId, type, name, i).lastInsertRowid);
      for (const k of keys) addPlace.run(userId, type, placeKey(k), k, id);
    });
  }
}

const catByName = (userId, type, name) =>
  db.prepare('SELECT * FROM categories WHERE user_id = ? AND type = ? AND name = ?').get(userId, type, name);

function fallbackCategory(userId, type) {
  ensureDefaults(userId);
  return catByName(userId, type, FALLBACK[type]) ?? getOrCreateCategory(userId, type, FALLBACK[type]);
}

export function getOrCreateCategory(userId, type, rawName) {
  checkType(type);
  ensureDefaults(userId);
  const name = capitalize(cleanName(rawName));
  if (!name) throw fail(400, 'Scrivi il nome della categoria');
  const found = catByName(userId, type, name);
  if (found) return found;
  const pos = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM categories WHERE user_id = ? AND type = ?').get(userId, type).p;
  const id = Number(db.prepare('INSERT INTO categories (user_id, type, name, position) VALUES (?, ?, ?, ?)').run(userId, type, name, pos).lastInsertRowid);
  return db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
}

/** La categoria che conosce una parola del luogo: vince la parola chiave più lunga. */
function guessFromWords(userId, type, key) {
  const ws = words(key);
  if (!ws.length) return null;
  const padded = ` ${ws.join(' ')} `;
  const rows = db.prepare(
    `SELECT p.key, c.* FROM places p JOIN categories c ON c.id = p.category_id
     WHERE p.user_id = ? AND p.type = ? ORDER BY length(p.key) DESC`
  ).all(userId, type);
  for (const r of rows) if (padded.includes(` ${words(r.key).join(' ')} `)) return r;
  return null;
}

function upsertPlace(userId, type, key, name, categoryId) {
  db.prepare(
    `INSERT INTO places (user_id, type, key, name, category_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, type, key) DO UPDATE SET category_id = excluded.category_id`
  ).run(userId, type, key, name, categoryId);
  return db.prepare('SELECT * FROM places WHERE user_id = ? AND type = ? AND key = ?').get(userId, type, key);
}

/**
 * Decide la categoria di un'operazione dal luogo (o dalla fonte) scritto.
 * tag: categoria esplicita ("#cene"), che vale anche per le prossime volte nello stesso luogo.
 * → { category, placeKey, place, needsCategory } — needsCategory: luogo nuovo, da chiedere.
 */
export function resolvePlace(userId, type, text, tag = null) {
  checkType(type);
  ensureDefaults(userId);
  const key = placeKey(text);
  const name = cleanName(text, 120);
  if (tag) {
    const cat = getOrCreateCategory(userId, type, tag);
    const place = key ? upsertPlace(userId, type, key, name, cat.id) : null;
    return { category: cat.name, placeKey: key, place, needsCategory: false };
  }
  if (!key) return { category: fallbackCategory(userId, type).name, placeKey: '', place: null, needsCategory: false };

  const known = db.prepare(
    `SELECT p.*, c.name AS category FROM places p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.user_id = ? AND p.type = ? AND p.key = ?`
  ).get(userId, type, key);
  if (known?.category) return { category: known.category, placeKey: key, place: known, needsCategory: false };

  const guess = guessFromWords(userId, type, key);
  if (guess) {
    const place = upsertPlace(userId, type, key, name, guess.id);
    return { category: guess.name, placeKey: key, place, needsCategory: false };
  }
  const place = known ?? upsertPlace(userId, type, key, name, null);
  return { category: fallbackCategory(userId, type).name, placeKey: key, place, needsCategory: true };
}

/** Registra un'operazione decidendo la categoria dal luogo. → { id, category, place, needsCategory } */
export function recordTransaction(userId, { type, cents, description, tag, date, source }) {
  const r = resolvePlace(userId, type, description, tag);
  const id = addTransaction(userId, { type, cents, category: r.category, description, date, source, placeKey: r.placeKey });
  return { id, ...r };
}

/** Sposta un luogo in un'altra categoria: si aggiornano anche le operazioni già registrate lì. */
export function setPlaceCategory(userId, placeId, categoryId) {
  const place = db.prepare('SELECT * FROM places WHERE id = ? AND user_id = ?').get(placeId, userId);
  if (!place) throw fail(404, 'Luogo non trovato');
  const cat = categoryId == null
    ? fallbackCategory(userId, place.type)
    : db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ? AND type = ?').get(categoryId, userId, place.type);
  if (!cat) throw fail(400, 'Categoria non valida');
  db.prepare('UPDATE places SET category_id = ? WHERE id = ?').run(cat.id, place.id);
  db.prepare('UPDATE transactions SET category = ? WHERE user_id = ? AND type = ? AND place_key = ?').run(cat.name, userId, place.type, place.key);
  return { place: { ...place, category_id: cat.id }, category: cat };
}

/** Aggiunge un luogo (o una parola chiave) a una categoria dalle impostazioni. */
export function addPlace(userId, categoryId, text) {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').get(categoryId, userId);
  if (!cat) throw fail(404, 'Categoria non trovata');
  const key = placeKey(text);
  if (!key) throw fail(400, 'Scrivi il nome del luogo');
  const place = upsertPlace(userId, cat.type, key, cleanName(text, 120), cat.id);
  db.prepare('UPDATE transactions SET category = ? WHERE user_id = ? AND type = ? AND place_key = ?').run(cat.name, userId, cat.type, key);
  return place;
}

export function deletePlace(userId, placeId) {
  return db.prepare('DELETE FROM places WHERE id = ? AND user_id = ?').run(placeId, userId).changes > 0;
}

export function renameCategory(userId, id, rawName) {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').get(id, userId);
  if (!cat) throw fail(404, 'Categoria non trovata');
  const name = capitalize(cleanName(rawName));
  if (!name) throw fail(400, 'Scrivi il nome della categoria');
  const clash = catByName(userId, cat.type, name);
  if (clash && clash.id !== cat.id) throw fail(409, `Esiste già la categoria "${clash.name}"`);
  db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(name, id);
  db.prepare('UPDATE transactions SET category = ? WHERE user_id = ? AND type = ? AND category = ?').run(name, userId, cat.type, cat.name);
  return { ...cat, name };
}

export function setBudget(userId, id, cents) {
  if (cents != null && !(Number.isInteger(cents) && cents > 0)) throw fail(400, 'Budget non valido');
  const r = db.prepare('UPDATE categories SET budget_cents = ? WHERE id = ? AND user_id = ? AND type = \'out\'').run(cents, id, userId);
  if (!r.changes) throw fail(404, 'Categoria non trovata');
}

/** Elimina una categoria: i suoi luoghi tornano da assegnare, le operazioni vanno in "Altro". */
export function deleteCategory(userId, id) {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').get(id, userId);
  if (!cat) throw fail(404, 'Categoria non trovata');
  if (cat.name === FALLBACK[cat.type]) throw fail(400, `"${cat.name}" serve per le operazioni senza categoria e non si può eliminare`);
  const fb = fallbackCategory(userId, cat.type);
  db.prepare('UPDATE transactions SET category = ? WHERE user_id = ? AND type = ? AND category = ?').run(fb.name, userId, cat.type, cat.name);
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
}

/** Categorie con i loro luoghi, più i luoghi ancora da assegnare (con quante operazioni hanno). */
export function categoriesView(userId) {
  ensureDefaults(userId);
  const cats = db.prepare('SELECT id, type, name, budget_cents AS budget FROM categories WHERE user_id = ? ORDER BY position, id').all(userId);
  const counts = new Map(db.prepare(
    `SELECT type || '|' || place_key AS k, COUNT(*) AS n FROM transactions WHERE user_id = ? AND place_key != '' GROUP BY type, place_key`
  ).all(userId).map((r) => [r.k, r.n]));
  const places = db.prepare('SELECT id, type, key, name, category_id FROM places WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(userId)
    .map((p) => ({ id: p.id, type: p.type, name: p.name, categoryId: p.category_id, n: counts.get(`${p.type}|${p.key}`) ?? 0 }));
  const view = { out: [], in: [], unassigned: places.filter((p) => p.categoryId == null) };
  for (const c of cats) view[c.type].push({ ...c, fallback: c.name === FALLBACK[c.type], places: places.filter((p) => p.categoryId === c.id) });
  return view;
}

export const categoryNames = (userId, type) => {
  ensureDefaults(userId);
  return db.prepare('SELECT id, name FROM categories WHERE user_id = ? AND type = ? ORDER BY position, id').all(userId, type);
};

// ───────── Migrazione una tantum: categorie vecchie → luoghi e categorie nuove ─────────
const OLD_DEFAULTS = new Set(['cibo', 'trasporti', 'casa', 'salute', 'svago', 'shopping', 'stipendio', 'entrate', 'altro']);

export function migrateToPlaces() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'places_v1'").get()) return;
  db.exec('BEGIN');
  try {
    for (const { id: userId } of db.prepare('SELECT id FROM users').all()) {
      ensureDefaults(userId);
      const txs = db.prepare('SELECT id, type, category, description FROM transactions WHERE user_id = ?').all(userId);
      const upd = db.prepare('UPDATE transactions SET category = ?, place_key = ? WHERE id = ?');
      for (const t of txs) {
        const custom = !OLD_DEFAULTS.has(String(t.category).toLowerCase());
        let r = resolvePlace(userId, t.type, t.description, custom ? t.category : null);
        // categorie vecchie che esistono ancora (Casa, Salute, Shopping, Stipendio) restano dove sono
        if (r.needsCategory) {
          const same = catByName(userId, t.type, t.category);
          if (same && !same.name.match(/^altr/i)) r = { ...r, category: setPlaceCategory(userId, r.place.id, same.id).category.name };
        }
        upd.run(r.category, r.placeKey, t.id);
      }
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('places_v1', datetime('now'))").run();
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
