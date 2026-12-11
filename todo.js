// To-do e lista della spesa, a pagina intera. Si aggiornano anche dal bot (todo …, spesa …).
import { $, el } from './lib.js';
import { call, mountShell, toast } from './shell.js';

const main = $('main');
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDay = (s, n) => { const [y, m, d] = s.split('-').map(Number); return localDate(new Date(y, m - 1, d + n)); };
const DAY = new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } };

let todos = { open: [], done: [] };
let shop = { open: [], done: [] };

function item({ checked, label, chip, onToggle, onDelete, sub }) {
  const cb = el('input', { type: 'checkbox', 'aria-label': label });
  cb.checked = checked;
  cb.onchange = () => act(() => onToggle(cb.checked));
  const del = el('button', { class: 'icon-btn', type: 'button', 'aria-label': `Elimina: ${label}`, title: 'Elimina' }, '×');
  del.onclick = () => act(onDelete);
  return el('li', { class: `item${checked ? ' done' : ''}` }, cb, el('span', { class: 'item-text' }, label, sub ? el('small', { class: 'blk muted' }, sub) : null), chip, del);
}

function groups(open) {
  const t = localDate(new Date());
  const g = [['In ritardo', []], ['Oggi', []], ['Domani', []], ['Questa settimana', []], ['Più avanti', []], ['Senza data', []]];
  for (const x of open) {
    const i = !x.due ? 5 : x.due < t ? 0 : x.due === t ? 1 : x.due === addDay(t, 1) ? 2 : x.due <= addDay(t, 7) ? 3 : 4;
    g[i][1].push(x);
  }
  return g.filter(([, l]) => l.length);
}

function renderTodos() {
  const box = $('todo-list');
  const t = localDate(new Date());
  const mk = (x, done) => item({
    checked: done, label: x.text,
    chip: x.due && !done ? el('span', { class: `pill${x.due < t ? ' late' : x.due === t ? ' soon' : ''}` }, x.due === t ? 'oggi' : DAY.format(new Date(`${x.due}T12:00:00Z`))) : null,
    onToggle: async (v) => { await call('PATCH', `/api/todos/${x.id}`, { done: v }); await loadTodos(); },
    onDelete: async () => { await call('DELETE', `/api/todos/${x.id}`); await loadTodos(); },
  });
  const gs = groups(todos.open);
  box.replaceChildren(...[
    ...gs.map(([name, list]) => el('div', { class: `grp${name === 'In ritardo' ? ' late' : ''}` }, el('h3', {}, name, el('span', { class: 'count' }, list.length)), el('ul', { class: 'items' }, ...list.map((x) => mk(x, false))))),
    gs.length ? null : el('p', { class: 'empty' }, 'Niente da fare. 🎉'),
    todos.done.length ? el('details', { class: 'done-wrap' }, el('summary', {}, `Fatte di recente (${todos.done.length})`), el('ul', { class: 'items' }, ...todos.done.map((x) => mk(x, true)))) : null].filter(Boolean));
  $('todo-count').textContent = todos.open.length ? `${todos.open.length} da fare` : '';
}

function renderShop() {
  const mk = (s, done) => item({
    checked: done, label: s.text,
    onToggle: async (v) => { await call('PATCH', `/api/shopping/${s.id}`, { done: v }); await loadShop(); },
    onDelete: async () => { await call('DELETE', `/api/shopping/${s.id}`); await loadShop(); },
  });
  $('shop-list').replaceChildren(...shop.open.map((s) => mk(s, false)), ...shop.done.map((s) => mk(s, true)));
  $('shop-empty').hidden = shop.open.length + shop.done.length > 0;
  $('shop-clear').hidden = !shop.done.length;
  $('shop-count').textContent = shop.open.length ? `${shop.open.length} da prendere` : '';
}

const loadTodos = async () => { todos = await call('GET', '/api/todos'); renderTodos(); };
const loadShop = async () => { shop = await call('GET', '/api/shopping'); renderShop(); };

function build() {
  const tf = el('form', { class: 'inline-form' },
    el('input', { name: 'text', placeholder: 'Nuova attività', required: true, maxlength: 200, 'aria-label': 'Nuova attività' }),
    el('input', { name: 'due', type: 'date', 'aria-label': 'Scadenza (facoltativa)' }),
    el('button', { class: 'btn primary', type: 'submit' }, 'Aggiungi'));
  tf.onsubmit = (e) => { e.preventDefault(); act(async () => { await call('POST', '/api/todos', { text: tf.text.value, due: tf.due.value || null }); tf.reset(); tf.text.focus(); await loadTodos(); }); };
  const sf = el('form', { class: 'inline-form' },
    el('input', { name: 'text', placeholder: 'Latte, pane, uova…', required: true, maxlength: 400, 'aria-label': 'Cosa comprare' }),
    el('button', { class: 'btn primary', type: 'submit' }, 'Aggiungi'));
  sf.onsubmit = (e) => { e.preventDefault(); act(async () => { const r = await call('POST', '/api/shopping', { text: sf.text.value }); if (r.skipped?.length) toast(`Già in lista: ${r.skipped.join(', ')}`); sf.reset(); sf.text.focus(); await loadShop(); }); };
  const clear = el('button', { class: 'btn small', type: 'button', id: 'shop-clear', hidden: true }, 'Togli i presi');
  clear.onclick = () => act(async () => { await call('DELETE', '/api/shopping'); await loadShop(); });
  main.replaceChildren(
    el('div', { class: 'intro' }, el('div', {}, el('h1', {}, 'To-do e spesa'), globalThis.QG_LOCAL ? null : el('p', {}, 'Si aggiornano anche dal bot: todo chiamare Marco domani, spesa latte, uova.'))),
    el('div', { class: 'duo' },
      el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h2', {}, 'To-do'), el('span', { class: 'aside', id: 'todo-count' })), tf, el('div', { id: 'todo-list' })),
      el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h2', {}, 'Lista della spesa'), el('span', { class: 'aside', id: 'shop-count' })), sf,
        el('ul', { class: 'items', id: 'shop-list' }), el('p', { class: 'empty', id: 'shop-empty', hidden: true }, 'La lista è vuota.'), el('div', { class: 'mt' }, clear))));
}

mountShell();
build();
Promise.all([loadTodos(), loadShop()]).catch((e) => toast(e.message));
setInterval(() => { if (!document.hidden) Promise.all([loadTodos(), loadShop()]).catch(() => {}); }, 60_000);
