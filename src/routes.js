// API della dashboard per un utente già autenticato, senza dipendere dal server HTTP:
// le usa src/server.js sul PC e phone/boot.js nella versione del telefono.
// Restituisce { status, data } (JSON), { status, text, headers } (testo), oppure null se il percorso non esiste.
import { makeLinkCode, unlinkTelegram } from './auth.js';
import { deleteTransaction, summary, thisMonth, today, db } from './db.js';
import {
  addPlace, categoriesView, categoryNames, deleteCategory, deletePlace, getOrCreateCategory,
  recordTransaction, renameCategory, setBudget, setPlaceCategory,
} from './categories.js';
import { plannerApi } from './planner-api.js';
import { moneyApi } from './money-api.js';
import { telegramEnabled } from './telegram.js';
import { parseAmountToCents } from './parser.js';

const monthOk = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const dateOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const ok = (data = { ok: true }, status = 200) => ({ status, data });
const err = (status, error) => ({ status, data: { error } });

export function exportCsv(userId) {
  const rows = db.prepare('SELECT date, type, amount_cents, category, description FROM transactions WHERE user_id = ? ORDER BY date, id').all(userId);
  const esc = (v) => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
  return '﻿' + ['data,tipo,importo,categoria,luogo', ...rows.map((r) => [r.date, r.type === 'in' ? 'entrata' : 'uscita', (r.amount_cents / 100).toFixed(2), esc(r.category), esc(r.description)].join(','))].join('\n');
}

/** readBody: funzione asincrona che restituisce il corpo JSON della richiesta. */
export async function appApi(user, method, url, readBody) {
  const path = url.pathname;

  if (path === '/api/me' && method === 'GET')
    return ok({
      username: user.username, telegramLinked: !!user.telegram_chat_id, botEnabled: telegramEnabled(),
      local: !!globalThis.QG_LOCAL,
      categories: { out: categoryNames(user.id, 'out').map((c) => c.name), in: categoryNames(user.id, 'in').map((c) => c.name) },
    });

  if (path === '/api/summary' && method === 'GET') {
    const month = url.searchParams.get('month') || thisMonth();
    if (!monthOk(month)) return err(400, 'Mese non valido');
    return ok(summary(user.id, month));
  }

  if (path === '/api/transactions' && method === 'POST') {
    const b = await readBody();
    const cents = parseAmountToCents(String(b.amount ?? ''));
    const category = String(b.category ?? '').trim().slice(0, 40);   // facoltativa: senza, la decide il luogo
    const description = String(b.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const date = b.date || today();
    if (!['in', 'out'].includes(b.type)) return err(400, 'Tipo non valido');
    if (!cents) return err(400, 'Importo non valido');
    if (!description) return err(400, b.type === 'in' ? "Scrivi da dove arriva l'entrata" : 'Scrivi dove hai speso');
    if (!dateOk(date)) return err(400, 'Data non valida');
    const r = recordTransaction(user.id, { type: b.type, cents, description, tag: category || null, date, source: 'web' });
    return ok({ id: r.id, category: r.category, needsCategory: r.needsCategory, placeId: r.place?.id ?? null }, 201);
  }

  const del = path.match(/^\/api\/transactions\/(\d+)$/);
  if (del && method === 'DELETE')
    return deleteTransaction(user.id, Number(del[1])) ? ok() : err(404, 'Non trovata');

  // categorie e luoghi
  if (path === '/api/categories' && method === 'GET') return ok(categoriesView(user.id));
  if (path === '/api/categories' && method === 'POST') {
    const b = await readBody();
    return ok(getOrCreateCategory(user.id, b.type, b.name), 201);
  }
  const cat = path.match(/^\/api\/categories\/(\d+)$/);
  if (cat && method === 'PATCH') {
    const b = await readBody();
    if (b.name != null) renameCategory(user.id, Number(cat[1]), b.name);
    if ('budget' in b) setBudget(user.id, Number(cat[1]), b.budget == null || b.budget === '' ? null : parseAmountToCents(String(b.budget)) ?? -1);
    return ok();
  }
  if (cat && method === 'DELETE') { deleteCategory(user.id, Number(cat[1])); return ok(); }
  if (path === '/api/places' && method === 'POST') {
    const b = await readBody();
    return ok(addPlace(user.id, Number(b.categoryId), b.name), 201);
  }
  const place = path.match(/^\/api\/places\/(\d+)$/);
  if (place && method === 'PATCH') {
    const b = await readBody();
    setPlaceCategory(user.id, Number(place[1]), b.categoryId == null ? null : Number(b.categoryId));
    return ok();
  }
  if (place && method === 'DELETE')
    return deletePlace(user.id, Number(place[1])) ? ok() : err(404, 'Non trovato');

  if (path === '/api/telegram/link-code' && method === 'POST') return ok({ code: makeLinkCode(user.id) });
  if (path === '/api/telegram/link' && method === 'DELETE') { unlinkTelegram(user.id); return ok(); }

  if (path === '/api/export.csv' && method === 'GET')
    return {
      status: 200, text: exportCsv(user.id),
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="entrate-uscite.csv"' },
    };

  return (await plannerApi(user, method, path, url, readBody)) ?? (await moneyApi(user, method, path, url, readBody));
}
