// API della dashboard per agenda, to-do, spesa, promemoria e impostazioni.
// Restituisce { status, data } oppure null se il percorso non è di sua competenza.
import {
  addReminder, addShopping, addTodo, clean, clearBought, deleteReminder, deleteShopping, deleteTodo,
  getSettings, listReminders, listShopping, listTodos, setShoppingDone, setTodoDone, splitItems, updateSettings,
} from './planner.js';
import { agendaDays, calendarSource } from './agenda.js';
import { rememberDeletedEventTodo, syncEventTodos } from './event-todos.js';
import { buildBriefing } from './messages.js';
import { loadCalendar, normalizeIcalUrl } from './calendar.js';
import {
  GoogleError, createGoogleEvent, deleteGoogleEvent, disconnectGoogle, googleConfigured, googleStatus, updateGoogleEvent,
} from './google.js';
import { sendMessage, telegramEnabled } from './telegram.js';
import { isRealDate, today, zonedToUtc } from './time.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const ok = (data = { ok: true }, status = 200) => ({ status, data });
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const dateOk = (s) => { const m = DATE.exec(s); return !!m && isRealDate(+m[1], +m[2], +m[3]); };

function settingsView(user) {
  const s = getSettings(user.id);
  let icalHost = null;
  try { icalHost = s.icalUrl && new URL(s.icalUrl).hostname; } catch { /* url non valido: ignorata */ }
  return {
    google: { configured: googleConfigured(), ...googleStatus(user.id) },
    calendarSource: calendarSource(user.id),
    icalSet: !!s.icalUrl, icalHost, briefingOn: s.briefingOn, briefingTime: s.briefingTime,
    eventReminderMin: s.eventReminderMin, telegramLinked: !!user.telegram_chat_id, botEnabled: telegramEnabled(),
  };
}

// evento dal modulo: { title, location, allDay, start, end } → dati validi per Google, oppure errore 400
const DATETIME = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
function parseEvent(b) {
  const title = clean(b.title);
  if (!title) throw fail(400, 'Scrivi il titolo dell\'evento');
  const allDay = !!b.allDay;
  const start = String(b.start ?? '');
  const end = String(b.end ?? '') || (allDay ? start : '');
  if (allDay) {
    if (!dateOk(start) || !dateOk(end)) throw fail(400, 'Data non valida');
    if (end < start) throw fail(400, 'La fine non può precedere l\'inizio');
  } else {
    const ms = [start, end].map((v) => {
      const m = DATETIME.exec(v);
      return m && isRealDate(+m[1], +m[2], +m[3]) ? zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]) : null;
    });
    if (ms.includes(null)) throw fail(400, 'Data e ora non valide');
    if (ms[1] <= ms[0]) throw fail(400, 'La fine deve essere dopo l\'inizio');
  }
  return { title, location: clean(b.location, 200), allDay, start, end };
}

// gli errori di Google diventano risposte della dashboard con il loro stato (mai 401)
async function viaGoogle(userId, fn) {
  if (calendarSource(userId) !== 'google') throw fail(409, 'Collega Google Calendar con accesso completo per modificare gli eventi');
  try { return await fn(); }
  catch (e) { throw e instanceof GoogleError ? fail(e.status, e.message) : e; }
}

export async function plannerApi(user, method, path, url, readJson) {
  const idMatch = path.match(/^\/api\/(todos|shopping|reminders)\/(\d+)$/);
  const id = idMatch ? Number(idMatch[2]) : null;
  const notFound = () => { throw fail(404, 'Non trovato'); };

  // --- to-do ---
  if (path === '/api/todos' && method === 'GET') { await syncEventTodos(user.id); return ok(listTodos(user.id, 8)); }
  if (path === '/api/todos' && method === 'POST') {
    const b = await readJson();
    const text = clean(b.text);
    if (!text) throw fail(400, 'Scrivi l\'attività');
    if (b.due && !dateOk(b.due)) throw fail(400, 'Data non valida');
    return ok({ id: addTodo(user.id, text, b.due || null) }, 201);
  }
  if (idMatch?.[1] === 'todos' && method === 'PATCH') {
    const b = await readJson();
    return setTodoDone(user.id, id, !!b.done) ? ok() : notFound();
  }
  if (idMatch?.[1] === 'todos' && method === 'DELETE') rememberDeletedEventTodo(user.id, id);
  if (idMatch?.[1] === 'todos' && method === 'DELETE') return deleteTodo(user.id, id) ? ok() : notFound();

  // --- spesa ---
  if (path === '/api/shopping' && method === 'GET') return ok(listShopping(user.id));
  if (path === '/api/shopping' && method === 'POST') {
    const items = splitItems((await readJson()).text);
    if (!items.length) throw fail(400, 'Scrivi cosa comprare');
    return ok(addShopping(user.id, items), 201);
  }
  if (path === '/api/shopping' && method === 'DELETE') return ok({ removed: clearBought(user.id) });
  if (idMatch?.[1] === 'shopping' && method === 'PATCH') {
    const b = await readJson();
    return setShoppingDone(user.id, id, !!b.done) ? ok() : notFound();
  }
  if (idMatch?.[1] === 'shopping' && method === 'DELETE') return deleteShopping(user.id, id) ? ok() : notFound();

  // --- agenda ---
  if (path === '/api/agenda' && method === 'GET') {
    const days = Math.min(42, Math.max(1, parseInt(url.searchParams.get('days'), 10) || 7));
    const from = url.searchParams.get('from');
    if (from && !dateOk(from)) throw fail(400, 'Data non valida');
    return ok(await agendaDays(user.id, from || today(), days));
  }

  // --- eventi (solo con Google collegato) ---
  if (path === '/api/events' && method === 'POST') {
    const ev = parseEvent(await readJson());
    return ok({ id: await viaGoogle(user.id, () => createGoogleEvent(user.id, ev)) }, 201);
  }
  const evMatch = path.match(/^\/api\/events\/([\w-]{1,1024})$/);
  if (evMatch && method === 'PATCH') {
    const ev = parseEvent(await readJson());
    await viaGoogle(user.id, () => updateGoogleEvent(user.id, evMatch[1], ev));
    return ok();
  }
  if (evMatch && method === 'DELETE') {
    await viaGoogle(user.id, () => deleteGoogleEvent(user.id, evMatch[1]));
    return ok();
  }
  if (path === '/api/google' && method === 'DELETE') {
    await disconnectGoogle(user.id);
    return ok(settingsView(user));
  }

  // --- promemoria ---
  if (path === '/api/reminders' && method === 'GET') return ok(listReminders(user.id));
  if (path === '/api/reminders' && method === 'POST') {
    const b = await readJson();
    const text = clean(b.text);
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(b.at ?? ''));
    if (!text) throw fail(400, 'Scrivi il testo del promemoria');
    if (!m || !isRealDate(+m[1], +m[2], +m[3]) || +m[4] > 23 || +m[5] > 59) throw fail(400, 'Data e ora non valide');
    const at = zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]);
    if (at <= Date.now()) throw fail(400, 'Quel momento è già passato');
    if (at > Date.now() + 366 * 86_400_000) throw fail(400, 'Massimo un anno nel futuro');
    return ok({ id: addReminder(user.id, text, at) }, 201);
  }
  if (idMatch?.[1] === 'reminders' && method === 'DELETE') return deleteReminder(user.id, id) ? ok() : notFound();

  // --- impostazioni ---
  if (path === '/api/settings' && method === 'GET') return ok(settingsView(user));
  if (path === '/api/settings' && method === 'PUT') {
    const b = await readJson();
    const patch = {};
    if (typeof b.icalUrl === 'string') {
      if (!b.icalUrl.trim()) patch.icalUrl = null;
      else {
        try {
          patch.icalUrl = normalizeIcalUrl(b.icalUrl);
          await loadCalendar(patch.icalUrl, { fresh: true }); // verifica subito che si legga davvero
        } catch (e) {
          throw fail(400, `Calendario non valido: ${e.message}`);
        }
      }
    }
    if (typeof b.briefingOn === 'boolean') patch.briefingOn = b.briefingOn;
    if (b.briefingTime !== undefined) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.briefingTime))) throw fail(400, 'Orario non valido');
      patch.briefingTime = b.briefingTime;
    }
    if (b.eventReminderMin !== undefined) {
      const n = Number(b.eventReminderMin);
      if (!Number.isInteger(n) || n < 0 || n > 1440) throw fail(400, 'Anticipo non valido');
      patch.eventReminderMin = n;
    }
    updateSettings(user.id, patch);
    return ok(settingsView(user));
  }

  // --- anteprima del briefing su Telegram ---
  if (path === '/api/briefing/test' && method === 'POST') {
    if (!telegramEnabled()) throw fail(400, 'Il bot Telegram non è attivo');
    if (!user.telegram_chat_id) throw fail(400, 'Collega prima Telegram');
    try { await sendMessage(user.telegram_chat_id, await buildBriefing(user.id)); }
    catch { throw fail(502, 'Invio non riuscito, riprova'); }
    return ok();
  }

  return null;
}
