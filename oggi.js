// Pagina "Oggi": la giornata, i soldi del mese, agenda, to-do, lista della spesa e promemoria.
import { $, el, eur } from './lib.js';
import { mountShell } from './shell.js';
import { isLocal, openIcs, reminderIcs } from './ics.js';

async function call(method, path, body) {
  const r = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { location.href = './login.html'; return new Promise(() => {}); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Errore');
  return data;
}

let toastTimer;
function toast(text) {
  const m = $('msg');
  m.textContent = text;
  m.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { m.hidden = true; }, 5000);
}
// esegue un'azione e mostra l'errore, se c'è, senza lasciare promise rifiutate
const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } };

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => localDate(new Date());
const addDay = (s, n) => { const [y, m, d] = s.split('-').map(Number); return localDate(new Date(y, m - 1, d + n)); };
const ddmm = (s) => s.slice(5).split('-').reverse().join('/');
const DAY = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const dayText = (date) => { const t = DAY.format(new Date(`${date}T12:00:00Z`)); return t[0].toUpperCase() + t.slice(1); };
const when = (ms) => {
  const d = new Date(ms);
  const day = localDate(d) === todayStr() ? 'Oggi' : localDate(d) === addDay(todayStr(), 1) ? 'Domani' : ddmm(localDate(d));
  return `${day} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function row({ checked, label, chip, onToggle, onDelete, extra }) {
  const li = el('li', { class: `item${checked ? ' done' : ''}` });
  const text = el('span', { class: 'item-text' }, label);
  const parts = [text, chip];
  if (onToggle) {
    const cb = el('input', { type: 'checkbox', 'aria-label': label });
    cb.checked = checked;
    cb.onchange = () => act(() => onToggle(cb.checked));
    parts.unshift(cb);
  }
  const del = el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Elimina: ${label}`, title: 'Elimina' }, '×');
  del.onclick = () => act(onDelete);
  li.append(...parts.filter(Boolean), extra, del);
  return li;
}

// ---------- agenda ----------
function renderAgenda(a) {
  const box = $('agenda');
  const settingsBtn = (text) => el('a', { class: 'btn small', href: './impostazioni.html#calendario' }, text);
  $('ev-add').hidden = !a.canEdit;
  if (!a.configured) {
    box.replaceChildren(el('p', { class: 'muted' }, 'Google Calendar non è ancora collegato.'), settingsBtn('Collega il calendario'));
    return;
  }
  if (a.error) {
    box.replaceChildren(el('p', { class: 'error' }, a.error), settingsBtn(a.needsReconnect ? 'Ricollega Google' : 'Controlla le impostazioni'));
    return;
  }
  box.replaceChildren(...a.days.map((d, i) => {
    const prefix = i === 0 ? 'Oggi' : i === 1 ? 'Domani' : null;
    return el('div', { class: `day${i === 0 ? ' today' : ''}` },
      el('h3', {}, prefix ? el('span', { class: 'day-tag' }, prefix) : null, dayText(d.date)),
      d.events.length
        ? el('ul', { class: 'events' }, ...d.events.map((ev) => {
            const time = ev.allDay || (!ev.time && !ev.endTime) ? 'Tutto il giorno'
              : ev.time && ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time ?? `fino alle ${ev.endTime}`;
            return el('li', {}, el('span', { class: 'ev-time' }, time),
              el('span', { class: 'ev-title' }, ev.title, ev.location ? el('span', { class: 'ev-loc' }, ` · ${ev.location}`) : null),
              ev.editable ? eventActions(ev) : null);
          }))
        : el('p', { class: 'muted none' }, 'Nessun impegno'));
  }));
}

function eventActions(ev) {
  const edit = el('button', { class: 'icon-btn edit', type: 'button', 'aria-label': `Modifica: ${ev.title}`, title: 'Modifica' }, '✎');
  edit.onclick = () => openEvent(ev);
  const del = el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Elimina: ${ev.title}`, title: 'Elimina' }, '×');
  del.onclick = () => act(async () => {
    const what = ev.recurring ? `Eliminare solo questa occorrenza di "${ev.title}"?` : `Eliminare "${ev.title}" da Google Calendar?`;
    if (!confirm(what)) return;
    await call('DELETE', `/api/events/${encodeURIComponent(ev.id)}`);
    await loadAgenda();
  });
  return el('span', { class: 'ev-actions' }, edit, del);
}
const loadAgenda = () => call('GET', '/api/agenda?days=7').then((a) => { renderAgenda(a); paintNext(a); }).catch((e) => toast(e.message));

// ---------- eventi (Google Calendar) ----------
const evDlg = $('event-dialog');
const evForm = $('event-form');
let editingId = null;
const evError = (text) => { $('ev-error').textContent = text ?? ''; $('ev-error').hidden = !text; };

// il tipo dei campi segue "Tutto il giorno": date oppure data+ora; i valori si convertono
function setAllDay(allDay) {
  for (const f of [evForm.start, evForm.end]) {
    const v = f.value;
    f.type = allDay ? 'date' : 'datetime-local';
    f.value = allDay ? v.slice(0, 10) : v.length === 10 ? `${v}T09:00` : v;
  }
}
evForm.allDay.onchange = () => setAllDay(evForm.allDay.checked);

function openEvent(ev) {
  evError();
  editingId = ev?.id ?? null;
  $('ev-heading').textContent = ev ? 'Modifica evento' : 'Nuovo evento';
  $('ev-note').hidden = !ev?.recurring;
  evForm.title.value = ev?.title ?? '';
  evForm.location.value = ev?.location ?? '';
  evForm.allDay.checked = !!ev?.allDay;
  evForm.start.type = evForm.end.type = ev?.allDay ? 'date' : 'datetime-local';
  if (ev) { evForm.start.value = ev.start; evForm.end.value = ev.end; }
  else { // prossima ora piena, durata un'ora
    const d = new Date(Date.now() + 3_600_000);
    d.setMinutes(0, 0, 0);
    evForm.start.value = `${localDate(d)}T${pad(d.getHours())}:00`;
    d.setHours(d.getHours() + 1);
    evForm.end.value = `${localDate(d)}T${pad(d.getHours())}:00`;
  }
  evDlg.showModal();
  evForm.title.focus();
}
$('ev-add').onclick = () => openEvent(null);
$('ev-cancel').onclick = () => evDlg.close();

// cambiando l'inizio la fine si sposta insieme (stessa durata)
let lastStart = null;
evForm.start.onfocus = () => { lastStart = evForm.start.value; };
evForm.start.onchange = () => {
  const a = evForm.start.value, b = evForm.end.value;
  if (!lastStart || !a || !b || a.length !== lastStart.length) return;
  const toMs = (v) => new Date(v.length === 10 ? `${v}T00:00` : v).getTime();
  const shifted = new Date(toMs(b) + (toMs(a) - toMs(lastStart)));
  evForm.end.value = a.length === 10 ? localDate(shifted) : `${localDate(shifted)}T${pad(shifted.getHours())}:${pad(shifted.getMinutes())}`;
  lastStart = a;
};

evForm.onsubmit = async (e) => {
  e.preventDefault();
  evError();
  const btn = e.submitter;
  btn.disabled = true;
  try {
    const body = { title: evForm.title.value, location: evForm.location.value, allDay: evForm.allDay.checked, start: evForm.start.value, end: evForm.end.value };
    if (editingId) await call('PATCH', `/api/events/${encodeURIComponent(editingId)}`, body);
    else await call('POST', '/api/events', body);
    evDlg.close();
    toast(editingId ? 'Evento aggiornato' : 'Evento creato');
    loadAgenda();
  } catch (err) { evError(err.message); }
  btn.disabled = false;
};

// ---------- to-do ----------
function dueChip(due) {
  if (!due) return null;
  const t = todayStr();
  const label = due < t ? `scaduta ${ddmm(due)}` : due === t ? 'oggi' : due === addDay(t, 1) ? 'domani' : ddmm(due);
  return el('span', { class: `pill${due < t ? ' late' : due === t ? ' soon' : ''}` }, label);
}
function renderTodos({ open, done }) {
  $('todos').replaceChildren(...open.map((t) => row({
    checked: false, label: t.text, chip: dueChip(t.due),
    onToggle: async () => { await call('PATCH', `/api/todos/${t.id}`, { done: true }); loadTodos(); },
    onDelete: async () => { await call('DELETE', `/api/todos/${t.id}`); loadTodos(); },
  })));
  $('todos-empty').hidden = open.length > 0;
  $('todos-done-wrap').hidden = done.length === 0;
  $('todos-done').replaceChildren(...done.map((t) => row({
    checked: true, label: t.text,
    onToggle: async () => { await call('PATCH', `/api/todos/${t.id}`, { done: false }); loadTodos(); },
    onDelete: async () => { await call('DELETE', `/api/todos/${t.id}`); loadTodos(); },
  })));
}
const loadTodos = () => call('GET', '/api/todos').then(renderTodos).catch((e) => toast(e.message));

$('todo-form').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target;
  act(async () => {
    await call('POST', '/api/todos', { text: f.text.value, due: f.due.value || null });
    f.reset();
    f.text.focus();
    await loadTodos();
  });
};

// ---------- spesa ----------
function renderShopping({ open, done }) {
  const item = (s, checked) => row({
    checked, label: s.text,
    onToggle: async (v) => { await call('PATCH', `/api/shopping/${s.id}`, { done: v }); loadShopping(); },
    onDelete: async () => { await call('DELETE', `/api/shopping/${s.id}`); loadShopping(); },
  });
  $('shopping').replaceChildren(...open.map((s) => item(s, false)), ...done.map((s) => item(s, true)));
  $('shop-empty').hidden = open.length + done.length > 0;
  $('shop-clear').hidden = done.length === 0;
}
const loadShopping = () => call('GET', '/api/shopping').then(renderShopping).catch((e) => toast(e.message));

$('shop-form').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target;
  act(async () => {
    await call('POST', '/api/shopping', { text: f.text.value });
    f.reset();
    f.text.focus();
    await loadShopping();
  });
};
$('shop-clear').onclick = () => act(async () => { await call('DELETE', '/api/shopping'); await loadShopping(); });

// ---------- promemoria ----------
// sul telefono non c'è il bot: il promemoria diventa un evento del Calendario di iOS con l'avviso
function calButton(r) {
  const b = el('button', { class: 'btn small', type: 'button', title: "Aggiungi al Calendario per ricevere l'avviso" }, 'Calendario');
  b.onclick = () => openIcs(reminderIcs(r), 'promemoria');
  return b;
}
if (isLocal()) {
  $('h-rem').textContent = 'Promemoria';
  document.querySelector('#rem-form ~ .hint').textContent = "Tocca «Calendario» per ricevere l'avviso dal Calendario dell'iPhone.";
}
function renderReminders(list) {
  $('reminders').replaceChildren(...list.map((r) => row({
    checked: false, label: r.text, chip: el('span', { class: 'pill' }, when(r.remind_at)),
    onDelete: async () => { await call('DELETE', `/api/reminders/${r.id}`); loadReminders(); },
    extra: isLocal() ? calButton(r) : null,
  })));
  $('rem-empty').hidden = list.length > 0;
}
const loadReminders = () => call('GET', '/api/reminders').then(renderReminders).catch((e) => toast(e.message));

function defaultReminderTime() {
  const d = new Date(Date.now() + 3_600_000);
  d.setMinutes(0, 0, 0);
  return `${localDate(d)}T${pad(d.getHours())}:00`;
}
$('rem-form').at.value = defaultReminderTime();
$('rem-form').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target;
  act(async () => {
    await call('POST', '/api/reminders', { text: f.text.value, at: f.at.value });
    f.text.value = '';
    f.at.value = defaultReminderTime();
    await loadReminders();
  });
};

// ---------- in alto: la giornata e i soldi del mese ----------
const WEEK = new Intl.DateTimeFormat('it-IT', { weekday: 'long' });
const DATE = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });
function paintDay() {
  const now = new Date();
  const w = WEEK.format(now);
  $('dc-week').textContent = w[0].toUpperCase() + w.slice(1);
  $('dc-date').textContent = DATE.format(now);
}
function minutesLabel(min) {
  if (min < 1) return 'Adesso';
  if (min < 60) return `Tra ${min} minuti`;
  const h = Math.floor(min / 60), m = min % 60;
  return `Tra ${h === 1 ? "un'ora" : `${h} ore`}${m ? ` e ${m} minuti` : ''}`;
}
// il prossimo impegno di oggi (o di domani, se oggi è finito)
function paintNext(a) {
  const box = $('dc-next');
  if (!a?.configured || a.error || !a.days?.length) { box.replaceChildren(globalThis.QG_LOCAL ? '' : 'Collega il calendario per vedere qui il prossimo impegno.'); return; }
  const now = new Date();
  const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const timed = (d) => d.events.filter((e) => !e.allDay && e.time);
  const next = timed(a.days[0]).find((e) => e.time >= hhmm);
  if (next) {
    const [h, m] = next.time.split(':').map(Number);
    const min = h * 60 + m - (now.getHours() * 60 + now.getMinutes());
    box.replaceChildren(minutesLabel(min), el('b', {}, `${next.time} ${next.title}${next.location ? `, ${next.location}` : ''}`));
    return;
  }
  const tomorrow = a.days[1] && (timed(a.days[1])[0] ?? a.days[1].events[0]);
  if (tomorrow) { box.replaceChildren('Oggi niente altro in agenda. Domani', el('b', {}, `${tomorrow.time ?? 'Tutto il giorno'} ${tomorrow.title}`)); return; }
  box.replaceChildren('Niente in agenda per oggi e domani.');
}
const DUE = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
function renderDues(list) {
  const t = todayStr();
  $('dues').replaceChildren(...list.map((d) => {
    const label = d.due < t ? 'in ritardo' : d.due === t ? 'oggi' : d.due === addDay(t, 1) ? 'domani' : DUE.format(new Date(`${d.due}T12:00:00Z`));
    return el('li', { class: 'item' },
      el('span', { class: 'item-text' }, d.name, el('span', { class: 'muted' }, ` ${eur(d.cents)}`)),
      el('span', { class: `pill${d.due < t ? ' late' : d.due <= addDay(t, 3) ? ' soon' : ''}` }, label));
  }));
  $('dues-empty').hidden = list.length > 0;
}
async function loadMoney() {
  try {
    const [s, w] = await Promise.all([call('GET', '/api/summary'), call('GET', '/api/wealth')]);
    const { income, expense } = s.totals;
    $('m-big').textContent = `${w.total < 0 ? '−' : ''}${eur(Math.abs(w.total))}`;
    // Patrimonio = la somma di dove sono i soldi (non le spese)
    const parts = [
      ['Circolante', w.available, 'var(--ink)'],
      ['Pocket', w.pocket, 'var(--oro)'],
      ['Risparmi', w.savings - w.invested, 'var(--indaco)'],
      ['Investiti', w.invested, 'var(--in)'],
    ];
    const top = Math.max(1, ...parts.map(([, v]) => Math.abs(v)));
    $('m-parts').replaceChildren(...parts.map(([name, v, color]) => {
      const bar = el('i');
      bar.style.width = `${(Math.max(0, v) / top) * 100}%`;
      bar.style.background = color;
      return el('div', { class: 'flow-row' }, el('span', {}, name), el('span', { class: 'flow-bar' }, bar),
        el('b', { class: v < 0 ? 'out-t' : '' }, `${v < 0 ? '−' : ''}${eur(Math.abs(v))}`));
    }));
    // Circolante sotto zero: i soldi mancanti sono stati presi da pocket/risparmi, il totale resta la somma
    if (w.available < 0) $('m-parts').append(el('p', { class: 'hint-s' },
      `Nel circolante mancano ${eur(-w.available)}: li hai coperti con pocket, risparmi o investimenti. Il patrimonio totale ne tiene già conto. Per rimettere in pari, usa "Sposta soldi" verso il disponibile.`));
    renderDues(w.upcoming);
    const month = new Intl.DateTimeFormat('it-IT', { month: 'long' }).format(new Date(`${s.asOf}T12:00:00Z`));
    $('m-day').textContent = `${month[0].toUpperCase()}${month.slice(1)}: entrate +${eur(income)}, uscite −${eur(expense)}.`;
  } catch (e) { toast(e.message); }
}

mountShell();
paintDay();
const loadAll = () => Promise.all([loadAgenda(), loadTodos(), loadShopping(), loadReminders(), loadMoney()]);
loadAll();
setInterval(() => { if (!document.hidden) loadAll(); }, 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll(); });
