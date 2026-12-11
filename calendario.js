// Calendario: mese o settimana con gli impegni di Google Calendar (o iCal) e le scadenze in rosso.
import { $, el } from './lib.js';
import { call, formDialog, mountShell, toast } from './shell.js';

const main = $('main');
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDay = (s, n) => { const [y, m, d] = s.split('-').map(Number); return localDate(new Date(y, m - 1, d + n)); };
const dow = (s) => (new Date(`${s}T12:00:00Z`).getUTCDay() + 6) % 7; // lunedì = 0
const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const WD = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'];
const LONG = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const longDay = (s) => { const t = LONG.format(new Date(`${s}T12:00:00Z`)); return t[0].toUpperCase() + t.slice(1); };
const btn = (label, fn, cls = 'btn') => { const b = el('button', { class: cls, type: 'button' }, label); b.onclick = fn; return b; };
const today = localDate(new Date());

let view = 'month';
let anchor = today;           // un giorno del mese / della settimana mostrati
let selected = today;
let A = null;                 // agenda
let dues = new Map();         // data → scadenze

const evTime = (ev) => (ev.allDay || (!ev.time && !ev.endTime) ? 'Tutto il giorno' : ev.time && ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time ?? `fino alle ${ev.endTime}`);

function range() {
  if (view === 'week') { const start = addDay(anchor, -dow(anchor)); return { start, days: 7 }; }
  const first = `${anchor.slice(0, 7)}-01`;
  return { start: addDay(first, -dow(first)), days: 42 };
}

async function load() {
  const { start, days } = range();
  const months = [...new Set([start.slice(0, 7), anchor.slice(0, 7), addDay(start, days - 1).slice(0, 7)])];
  const [a, ...recs] = await Promise.all([
    call('GET', `/api/agenda?from=${start}&days=${days}`),
    ...months.map((m) => call('GET', `/api/recurring?month=${m}`)),
  ]);
  A = a;
  dues = new Map();
  for (const r of recs) for (const it of r.items) if (it.status !== 'skipped') { if (!dues.has(it.due)) dues.set(it.due, []); dues.get(it.due).push(it); }
  render();
}

const dayOf = (date) => A.days?.find((d) => d.date === date) ?? { date, events: [] };

// ───────── Eventi (solo con Google collegato) ─────────
function eventDialog(ev, date) {
  const startDefault = `${date}T09:00`;
  formDialog({
    title: ev ? 'Modifica evento' : 'Nuovo evento',
    intro: ev?.recurring ? 'Evento ricorrente: la modifica riguarda solo questa occorrenza.' : null,
    submit: ev ? 'Salva' : 'Crea',
    fields: [
      { name: 'title', label: 'Titolo', required: true, value: ev?.title ?? '', max: 200 },
      { name: 'location', label: 'Luogo (facoltativo)', value: ev?.location ?? '', max: 200 },
      { name: 'allDay', label: 'Durata', options: [['', 'Con orario'], ['1', 'Tutto il giorno']], value: ev?.allDay ? '1' : '' },
      { name: 'start', label: 'Inizio (per tutto il giorno conta solo la data)', type: 'datetime-local', required: true, value: ev ? (ev.start.length === 10 ? `${ev.start}T00:00` : ev.start) : startDefault },
      { name: 'end', label: 'Fine', type: 'datetime-local', required: true, value: ev ? (ev.end.length === 10 ? `${ev.end}T23:59` : ev.end) : `${date}T10:00` },
    ],
    danger: ev ? { label: 'Elimina', confirm: ev.recurring ? `Eliminare solo questa occorrenza di "${ev.title}"?` : `Eliminare "${ev.title}" da Google Calendar?`, onClick: async () => { await call('DELETE', `/api/events/${encodeURIComponent(ev.id)}`); toast('Evento eliminato'); await load(); } } : null,
    onSubmit: async (d) => {
      const allDay = d.allDay === '1';
      const body = { title: d.title, location: d.location, allDay, start: allDay ? d.start.slice(0, 10) : d.start, end: allDay ? d.end.slice(0, 10) : d.end };
      if (ev) await call('PATCH', `/api/events/${encodeURIComponent(ev.id)}`, body);
      else await call('POST', '/api/events', body);
      toast(ev ? 'Evento aggiornato' : 'Evento creato');
      await load();
    },
  });
}

function dayPanel() {
  const d = dayOf(selected);
  const ds = dues.get(selected) ?? [];
  const add = A.canEdit ? btn('+ Evento', () => eventDialog(null, selected), 'btn small') : null;
  return el('section', { class: 'panel day-panel' },
    el('div', { class: 'panel-head' }, el('h2', {}, selected === today ? `Oggi, ${longDay(selected).split(' ').slice(1).join(' ')}` : longDay(selected)), add),
    d.events.length || ds.length ? el('ul', { class: 'dayl' },
      ...d.events.map((ev) => el('li', {},
        el('time', {}, evTime(ev)), el('span', { class: 'ev-t' }, ev.title), ev.location ? el('p', { class: 's' }, ev.location) : null,
        ev.editable ? btn('Modifica', () => eventDialog(ev, selected), 'linkbtn') : null)),
      ...ds.map((it) => el('li', { class: 'due' }, el('time', {}, it.status === 'paid' ? 'Scadenza pagata' : 'Scadenza'), el('span', { class: 'ev-t' }, `${it.name}, ${(it.cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' })}`), el('a', { class: 's blk', href: './scadenze.html' }, 'Vai alle scadenze'))))
      : el('p', { class: 'empty' }, 'Niente in programma.'),
    A.configured || globalThis.QG_LOCAL ? null : el('p', { class: 'sub mt' }, 'Il calendario non è collegato. ', el('a', { href: './impostazioni.html#calendario' }, 'Collegalo nelle Impostazioni'), '.'),
    A.error ? el('p', { class: 'error mt' }, A.error) : null);
}

function monthGrid() {
  const { start } = range();
  const cur = anchor.slice(0, 7);
  return el('div', { class: 'mcal', role: 'grid', 'aria-label': `${MESI[Number(cur.slice(5)) - 1]} ${cur.slice(0, 4)}` },
    ...WD.map((w) => el('div', { class: 'h', role: 'columnheader' }, w)),
    ...Array.from({ length: 42 }, (_, i) => {
      const date = addDay(start, i);
      const d = dayOf(date);
      const ds = dues.get(date) ?? [];
      const items = [
        ...d.events.map((ev) => el('span', { class: `ev${ev.allDay ? ' all' : ''}` }, ev.time ? `${ev.time} ${ev.title}` : ev.title)),
        ...ds.map((it) => el('span', { class: `ev due${it.status === 'paid' ? ' paid' : ''}` }, it.name)),
      ];
      const more = items.length > 3 ? el('span', { class: 'more' }, `+${items.length - 3}`) : null;
      const b = el('button', {
        type: 'button', role: 'gridcell', class: `d${date.slice(0, 7) !== cur ? ' o' : ''}${date === today ? ' today' : ''}${date === selected ? ' sel' : ''}`,
        'aria-label': `${longDay(date)}: ${d.events.length} impegni${ds.length ? `, ${ds.length} scadenze` : ''}`, 'aria-pressed': date === selected,
      }, el('b', {}, Number(date.slice(8))), ...items.slice(0, 3), more);
      b.onclick = () => { selected = date; render(); };
      return b;
    }));
}

function weekList() {
  const { start } = range();
  return el('div', { class: 'week' }, ...Array.from({ length: 7 }, (_, i) => {
    const date = addDay(start, i);
    const d = dayOf(date);
    const ds = dues.get(date) ?? [];
    const b = el('button', { type: 'button', class: `wday${date === today ? ' today' : ''}${date === selected ? ' sel' : ''}` },
      el('h3', {}, longDay(date)),
      d.events.length || ds.length ? el('ul', {},
        ...d.events.map((ev) => el('li', {}, el('span', { class: 'wt' }, evTime(ev)), ev.title)),
        ...ds.map((it) => el('li', { class: 'due' }, el('span', { class: 'wt' }, 'Scadenza'), it.name)))
        : el('p', { class: 'none' }, 'Niente'));
    b.onclick = () => { selected = date; render(); };
    return b;
  }));
}

function render() {
  const { start } = range();
  const title = view === 'month'
    ? `${MESI[Number(anchor.slice(5, 7)) - 1]} ${anchor.slice(0, 4)}`
    : `${Number(start.slice(8))} ${MESI[Number(start.slice(5, 7)) - 1].slice(0, 3).toLowerCase()} – ${Number(addDay(start, 6).slice(8))} ${MESI[Number(addDay(start, 6).slice(5, 7)) - 1].slice(0, 3).toLowerCase()}`;
  const step = (n) => () => {
    if (view === 'week') anchor = addDay(anchor, 7 * n);
    else { const [y, m] = anchor.split('-').map(Number); anchor = localDate(new Date(y, m - 1 + n, 1)); }
    selected = view === 'week' ? addDay(anchor, -dow(anchor)) : anchor.slice(0, 7) === today.slice(0, 7) ? today : anchor;
    load().catch((e) => toast(e.message));
  };
  const prev = btn('‹', step(-1), 'btn icon'); prev.setAttribute('aria-label', 'Precedente');
  const next = btn('›', step(1), 'btn icon'); next.setAttribute('aria-label', 'Successivo');
  const seg = el('div', { class: 'seg plain small-seg', role: 'group', 'aria-label': 'Vista' },
    ...[['week', 'Settimana'], ['month', 'Mese']].map(([k, l]) => {
      const b = el('button', { type: 'button', class: view === k ? 'on' : '', 'aria-pressed': view === k }, l);
      b.onclick = () => { view = k; anchor = selected; load().catch((e) => toast(e.message)); };
      return b;
    }));
  const todayBtn = btn('Oggi', () => { anchor = today; selected = today; load().catch((e) => toast(e.message)); });
  main.replaceChildren(
    el('div', { class: 'intro' },
      el('nav', { class: 'month-nav', 'aria-label': 'Periodo' }, prev, el('h1', {}, title), next),
      el('div', { class: 'tools' }, todayBtn, seg, A.canEdit ? btn('+ Evento', () => eventDialog(null, selected), 'btn primary') : null)),
    el('div', { class: 'cal-layout' }, view === 'month' ? monthGrid() : weekList(), dayPanel()),
    el('p', { class: 'hint-s' }, 'In rosso le scadenze e i pagamenti ricorrenti della pagina Scadenze.'));
}

mountShell();
load().catch((e) => toast(e.message));
