import {
  $, el, svg, eur, eurRound, monthName, monthLabel, dayLabel, plural, hideTip, reducedMotion,
} from './lib.js';
import {
  paceChart, paceModel, paceTable, monthsChart, monthsTable, avgExpense, calendar, calendarTable, priciestDay, spark,
} from './charts.js';
import { call, mountShell } from './shell.js';

// ───────── Stato ─────────
let s = null;                                   // ultimo riepilogo caricato
let month = new URLSearchParams(location.search).get('mese'); // null = mese corrente
// filtri della tabella: giorno, categoria { type, name }, luogo { type, key, name }, tipo, ricerca
const filter = { day: null, cat: null, place: null, kind: 'all', q: '' };
const open = new Set();                         // categorie aperte ("out|Spesa")
let showAllPlaces = false;
let firstPaint = true;
let me = null;

const shift = (m, d) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + d, 1)).toISOString().slice(0, 7);
const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// ───────── Piccoli componenti ─────────
const triangle = (down) => {
  const v = svg('svg', { viewBox: '0 0 10 10', 'aria-hidden': 'true' });
  v.append(svg('path', { d: down ? 'M5 9.5 9.5 1.5h-9z' : 'M5 .5l4.5 8h-9z', fill: 'currentColor' }));
  return v;
};
/** Variazione rispetto al periodo di confronto. `upIsGood`: salire è un bene (entrate) o un male (uscite). */
function delta(cur, prev, upIsGood, vs, none = 'senza confronto') {
  if (!prev) return cur ? el('span', { class: 'delta flat', 'aria-label': `nessun dato a ${vs}` }, none) : el('span', { class: 'delta flat' }, '–');
  const p = Math.round(((cur - prev) / prev) * 100);
  if (p === 0) return el('span', { class: 'delta flat', 'aria-label': `invariato rispetto a ${vs}` }, 'invariato');
  const up = p > 0;
  const text = Math.abs(p) > 999 ? '>999%' : `${Math.abs(p)}%`;
  return el('span', { class: `delta ${up === upIsGood ? 'good' : 'bad'}`, 'aria-label': `${up ? 'in aumento' : 'in calo'} del ${text} rispetto a ${vs}` }, triangle(!up), text);
}
function fig({ key, label, value, cls, sub = [] }) {
  return el('div', { class: 'fig' },
    el('span', { class: 'fig-label' }, key ? el('i', { class: `key ${key}` }) : null, label),
    el('strong', { class: `fig-value ${cls ?? ''}` }, value),
    el('span', { class: 'fig-sub' }, ...sub));
}
const signedEur = (c) => `${c < 0 ? '−' : c > 0 ? '+' : ''}${eur(Math.abs(c))}`;

// ───────── Cifre del mese ─────────
function renderFigs(P) {
  const { income, expense, balance } = s.totals;
  const c = s.compare;
  const vs = monthName(c.month);
  const i = s.months.findIndex((m) => m.month === s.month);
  const last6 = (key) => s.months.slice(Math.max(0, i - 5), i + 1).map((m) => m[key]);
  const perDay = P.elapsed ? Math.round(expense / P.elapsed) : 0;
  const prevPerDay = c.upto ? Math.round(c.expense / c.upto) : 0;
  const nIn = s.transactions.filter((t) => t.type === 'in').length;
  const nOut = s.transactions.length - nIn;
  $('figs').replaceChildren(
    fig({ key: 'in', label: 'Entrate', value: `+${eur(income)}`, cls: 'in-t', sub: [delta(income, c.income, true, vs), spark(last6('income'), 'in', 'Entrate degli ultimi 6 mesi'), plural(nIn, 'entrata', 'entrate')] }),
    fig({ key: 'out', label: 'Uscite', value: `−${eur(expense)}`, cls: 'out-t', sub: [delta(expense, c.expense, false, vs), spark(last6('expense'), 'out', 'Uscite degli ultimi 6 mesi'), plural(nOut, 'spesa', 'spese')] }),
    fig({ label: 'Rimasto nel mese', value: signedEur(balance), sub: [income ? `il ${pct(balance, income)}% delle entrate` : 'nessuna entrata'] }),
    fig({ label: 'Spesa al giorno', value: eur(perDay), sub: [delta(perDay, prevPerDay, false, vs), `in ${plural(P.elapsed, 'giorno', 'giorni')}`] }));

  const name = monthName(s.month);
  let note;
  if (!income && !expense) note = globalThis.QG_LOCAL ? `Nessuna operazione in ${name}. Aggiungila qui sotto.` : `Nessuna operazione in ${name}. Scrivi al bot Telegram, per esempio "12 bar", oppure aggiungila qui sotto.`;
  else if (s.current && P.projected != null)
    note = P.basis === 'prev'
      ? `Se il resto del mese va come ${P.prevName}, chiuderai a circa ${eurRound(P.projected)} di uscite.`
      : `Di questo passo chiuderai il mese a circa ${eurRound(P.projected)} di uscite.`;
  else if (expense > income) note = `In ${name} hai speso ${eur(expense - income)} più di quanto è entrato.`;
  else note = `In ${name} hai speso il ${pct(expense, income)}% di quanto è entrato.`;
  const hasCmp = c.income > 0 || c.expense > 0;
  $('figs-note').textContent = `${note} ${hasCmp ? `Le variazioni sono rispetto a ${vs}${s.current ? `, fino al giorno ${c.upto}` : ''}.` : ''}`;
}

function legendItem(cls, text) { return el('li', {}, el('i', { class: `lk ${cls}` }), text); }
function renderPace(P, animate) {
  const hasPrev = (P.prevCum.at(-1) ?? 0) > 0;
  const j = Math.min(P.elapsed, P.prevCum.length) - 1;
  let sub = 'La linea sale a ogni spesa. Quella tratteggiata verde sono le entrate del mese.';
  if (!P.spent && !hasPrev) sub = 'Ancora nessuna spesa da mostrare.';
  else if (hasPrev && P.spent) {
    const d = P.spent - P.prevCum[j];
    const more = d > 0 ? 'in più' : 'in meno';
    sub = s.current
      ? (d === 0 ? `Finora spendi come a ${P.prevName}, allo stesso giorno.` : `Finora ${eur(Math.abs(d))} ${more} di ${P.prevName}, allo stesso giorno.`)
      : (d === 0 ? `Chiuso alla pari con ${P.prevName}.` : `Chiuso a ${eurRound(P.spent)}: ${eurRound(Math.abs(d))} ${more} di ${P.prevName}.`);
  }
  $('pace-sub').textContent = sub;
  $('pace-legend').replaceChildren(...[
    legendItem('line out', cap(P.name)),
    hasPrev ? legendItem('line ghost', cap(P.prevName)) : null,
    P.projected != null ? legendItem('line dots', 'proiezione a fine mese') : null,
    P.income > 0 ? legendItem('line in', 'entrate del mese') : null,
  ].filter(Boolean));
  paceChart($('pace'), s, { animate });
  $('pace-table').replaceChildren(paceTable(s));
}

// ───────── Categorie (uscite) e fonti (entrate): righe che si aprono sui luoghi ─────────
function goToOps() { $('ops').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }); }
function setPlace(type, p) {
  filter.place = { type, key: p.key, name: p.name };
  filter.cat = null;
  filter.kind = type;
  renderAll();
  goToOps();
}
function setCat(type, name) {
  filter.cat = { type, name };
  filter.place = null;
  filter.kind = type;
  renderAll();
  goToOps();
}

function drill(type, c) {
  const box = el('div', { class: `drill ${type}`, id: `drill-${type}-${c.category.replace(/\W+/g, '-')}` });
  for (const p of c.places) {
    const b = el('button', { type: 'button', class: 'drill-row', 'aria-label': `${cap(p.name)}: ${eur(p.total)}, ${plural(p.n, 'volta', 'volte')}. Mostra le operazioni` },
      el('span', {}, cap(p.name), el('small', {}, plural(p.n, 'volta', 'volte'))),
      el('b', {}, eur(p.total)));
    b.onclick = () => setPlace(type, p);
    box.append(b);
  }
  const all = el('button', { type: 'button', class: 'linkbtn' }, `Vedi ${c.n === 1 ? "l'operazione" : `le ${c.n} operazioni`} una per una`);
  all.onclick = () => setCat(type, c.category);
  box.append(all);
  return box;
}

function catRow(type, c, max, total) {
  const id = `${type}|${c.category}`;
  const expanded = open.has(id);
  const share = pct(c.total, total);
  let barCls = type === 'in' ? 'in' : '';
  let budgetNote = null;
  if (type === 'out' && c.budget) {
    const used = pct(c.total, c.budget);
    barCls = used >= 100 ? 'over' : used >= 80 ? 'warn' : '';
    budgetNote = el('span', { class: used >= 100 ? 'over' : used >= 80 ? 'warn' : '' }, `${used}% di ${eurRound(c.budget)}`);
  }
  const bar = el('span', { class: `row-bar ${barCls}` });
  bar.style.width = `${Math.max(2, type === 'out' && c.budget ? Math.min(100, pct(c.total, c.budget)) : (c.total / max) * 100)}%`;
  const names = c.places.slice(0, 3).map((p) => cap(p.name)).join(', ') + (c.places.length > 3 ? '…' : '');
  const vs = monthName(s.compare.month);
  const b = el('button', { type: 'button', class: 'row', 'aria-expanded': expanded },
    el('span', { class: 'row-name' }, el('span', { class: 'chev', 'aria-hidden': 'true' }, '▶'), c.category),
    el('span', { class: 'row-amt' }, type === 'in' ? `+${eur(c.total)}` : eur(c.total)),
    el('span', { class: 'row-track', 'aria-hidden': 'true' }, bar),
    el('span', { class: 'row-meta' }, names || '–'),
    el('span', { class: 'row-meta end' },
      budgetNote ?? `${share}%`,
      type === 'out' ? delta(c.total, c.prev, false, vs, '') : null,
      type === 'out' ? spark(c.trend, 'out', `${c.category} negli ultimi 6 mesi`) : null));
  b.onclick = () => { expanded ? open.delete(id) : open.add(id); renderCats(); renderIncomes(); };
  return el('li', {}, b, expanded ? drill(type, c) : null);
}

function renderCats() {
  const list = s.byCategory;
  const total = list.reduce((a, c) => a + c.total, 0);
  const name = monthName(s.month);
  $('cats-aside').textContent = list.length ? 'tocca una categoria per vedere dove' : '';
  if (!list.length) {
    $('cats-sub').textContent = '';
    $('cats').replaceChildren(el('li', { class: 'empty' }, `Nessuna uscita in ${name}. Quando registri una spesa vedrai qui in che categorie finiscono i soldi.`));
    return;
  }
  const top = list[0];
  const budgets = list.filter((c) => c.budget && c.total >= c.budget * 0.8);
  $('cats-sub').textContent = [
    list.length === 1 ? `Tutte le uscite di ${name} sono in ${top.category}.` : `${top.category} pesa per il ${pct(top.total, total)}% delle uscite.`,
    budgets.length ? `Budget quasi finito o superato: ${budgets.map((c) => c.category).join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  const max = Math.max(...list.map((c) => c.total));
  $('cats').replaceChildren(...list.map((c) => catRow('out', c, max, total)));
}

function renderIncomes() {
  const list = s.incomeByCategory;
  if (!list.length) {
    $('incomes').replaceChildren(el('li', { class: 'empty' }, `Nessuna entrata in ${monthName(s.month)}.${globalThis.QG_LOCAL ? '' : ' Dal bot: "+1500 stipendio".'}`));
    return;
  }
  const total = list.reduce((a, c) => a + c.total, 0);
  const max = Math.max(...list.map((c) => c.total));
  $('incomes').replaceChildren(...list.map((c) => catRow('in', c, max, total)));
}

function renderPlaces() {
  const list = s.byPlace;
  if (!list.length) {
    $('places').replaceChildren(el('li', { class: 'empty' }, 'I luoghi dove spendi compariranno qui, dal più caro.'));
    $('places-more').hidden = true;
    return;
  }
  const shown = showAllPlaces ? list : list.slice(0, 6);
  const max = list[0].total;
  $('places').replaceChildren(...shown.map((p, i) => {
    const bar = el('span', { class: 'row-bar place' });
    bar.style.width = `${Math.max(2, (p.total / max) * 100)}%`;
    const sel = filter.place?.type === 'out' && filter.place.key === p.key;
    const b = el('button', { type: 'button', class: 'row', 'aria-pressed': sel },
      el('span', { class: 'row-name' }, el('span', { class: 'rank' }, i + 1), cap(p.name), el('span', { class: 'cat' }, p.category)),
      el('span', { class: 'row-amt' }, eur(p.total)),
      el('span', { class: 'row-track', 'aria-hidden': 'true' }, bar),
      el('span', { class: 'row-meta' }, plural(p.n, 'volta', 'volte')),
      el('span', { class: 'row-meta end' }, `${pct(p.total, s.totals.expense)}% delle uscite`));
    b.onclick = () => (sel ? (filter.place = null, renderAll()) : setPlace('out', p));
    return el('li', {}, b);
  }));
  const more = $('places-more');
  more.hidden = list.length <= 6;
  more.textContent = showAllPlaces ? 'Mostra meno' : `Tutti i luoghi (${list.length})`;
}

function renderMonths() {
  const avg = avgExpense(s.months, s.asOf);
  $('months-sub').textContent = avg > 0 ? `In media spendi ${eurRound(avg)} al mese. Scegli un mese per aprirlo.` : 'Scegli un mese per aprirlo.';
  monthsChart($('months'), s, (m) => { month = m; load(); });
  $('months-table').replaceChildren(monthsTable(s));
}

function renderCalendar() {
  const top = priciestDay(s);
  $('cal-sub').textContent = top ? `Il giorno più caro: ${dayLabel(s.month, top.day)}, ${eur(top.out)}. Scegli un giorno per filtrare le operazioni.` : 'Nessuna spesa registrata in questo mese.';
  calendar($('cal'), s, filter.day, (d) => { filter.day = d; renderCalendar(); renderTable(); });
  $('cal-table').replaceChildren(calendarTable(s));
}

// ───────── Operazioni ─────────
const WEEKDAY = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const dayShort = (iso) => `${WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()]} ${Number(iso.slice(8))}`;

function renderTable() {
  const q = filter.q.trim().toLowerCase();
  const rows = s.transactions.filter((t) =>
    (filter.kind === 'all' || t.type === filter.kind) &&
    (filter.day == null || Number(t.date.slice(8)) === filter.day) &&
    (filter.cat == null || (t.type === filter.cat.type && t.category === filter.cat.name)) &&
    (filter.place == null || (t.type === filter.place.type && t.place_key === filter.place.key)) &&
    (!q || `${t.category} ${t.description}`.toLowerCase().includes(q)));

  document.querySelectorAll('#kind input').forEach((r) => { r.checked = r.value === filter.kind; });
  const chip = (text, clear) => {
    const x = el('button', { type: 'button', 'aria-label': `Togli il filtro: ${text}` }, '×');
    x.onclick = () => { clear(); renderAll(); };
    return el('span', { class: 'chip' }, text, x);
  };
  $('chips').replaceChildren(...[
    filter.day != null ? chip(dayLabel(s.month, filter.day), () => { filter.day = null; }) : null,
    filter.cat ? chip(filter.cat.name, () => { filter.cat = null; }) : null,
    filter.place ? chip(cap(filter.place.name), () => { filter.place = null; }) : null,
  ].filter(Boolean));

  $('rows').replaceChildren(...rows.map((t) => {
    const del = el('button', { class: 'btn small', type: 'button', 'aria-label': `Elimina: ${t.description || t.category} ${eur(t.amount_cents)}` }, 'Elimina');
    del.onclick = async () => {
      if (!confirm('Eliminare questa operazione?')) return;
      await call('DELETE', `/api/transactions/${t.id}`);
      load();
    };
    return el('tr', {},
      el('td', {}, dayShort(t.date)),
      el('td', { class: 'place' }, cap(t.description) || el('span', { class: 'muted' }, 'senza luogo'), t.source === 'bot' ? el('span', { class: 'tag' }, 'bot') : null),
      el('td', {}, el('span', { class: 'cat' }, t.category)),
      el('td', { class: `amt ${t.type}` }, `${t.type === 'in' ? '+' : '−'}${eur(t.amount_cents)}`),
      el('td', {}, del));
  }));

  const filtered = filter.day != null || filter.cat || filter.place || filter.kind !== 'all' || q;
  const empty = $('empty');
  empty.hidden = rows.length > 0;
  if (!rows.length) empty.textContent = filtered ? 'Nessuna operazione corrisponde ai filtri.' : `Nessuna operazione in ${monthName(s.month)}.`;
  const sum = (k) => rows.filter((t) => t.type === k).reduce((a, t) => a + t.amount_cents, 0);
  $('tx-foot').textContent = rows.length
    ? `${plural(rows.length, 'operazione', 'operazioni')}: entrate ${eur(sum('in'))}, uscite ${eur(sum('out'))}.`
    : '';
  document.querySelector('.table-wrap').hidden = !rows.length;
}

function renderAll() { renderCats(); renderIncomes(); renderPlaces(); renderTable(); }

function render() {
  const P = paceModel(s);
  hideTip();
  $('month-label').textContent = monthLabel(s.month);
  $('next').disabled = s.month >= s.asOf.slice(0, 7);
  $('today').disabled = s.current;
  renderFigs(P);
  renderPace(P, firstPaint && !reducedMotion());
  renderAll();
  renderMonths();
  renderCalendar();
  firstPaint = false;
  const form = $('add');
  if (!form.date.value) form.date.value = s.asOf;
}

async function load() {
  document.body.classList.add('loading');
  try {
    const next = await call('GET', `/api/summary${month ? `?month=${month}` : ''}`);
    if (!s || next.month !== s.month) { filter.day = null; filter.cat = null; filter.place = null; open.clear(); }
    s = next;
    month = s.month;
    render();
  } finally { document.body.classList.remove('loading'); }
}

// ───────── Ridimensionamento: i grafici si ridisegnano alla nuova larghezza ─────────
const widths = new Map();
const ro = new ResizeObserver((entries) => {
  if (!s) return;
  let dirty = false;
  for (const e of entries) {
    const w = Math.round(e.contentRect.width);
    if (widths.has(e.target.id) && Math.abs(widths.get(e.target.id) - w) < 2) continue;
    widths.set(e.target.id, w);
    dirty = true;
  }
  if (dirty) requestAnimationFrame(() => { paceChart($('pace'), s); monthsChart($('months'), s, (m) => { month = m; load(); }); });
});
ro.observe($('pace')); ro.observe($('months'));

// ───────── Vista grafico / tabella ─────────
const VIEWS = { pace: ['pace', 'pace-table'], months: ['months', 'months-table'], cal: ['cal', 'cal-table'] };
document.querySelectorAll('.viewtoggle').forEach((b) => {
  b.onclick = () => {
    const [viz, tbl] = VIEWS[b.dataset.view].map($);
    const showTable = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', showTable);
    b.textContent = showTable ? 'Vedi grafico' : 'Vedi tabella';
    viz.hidden = showTable;
    tbl.hidden = !showTable;
    if (b.dataset.view === 'cal') $('cal-legend').hidden = showTable;
    hideTip();
  };
});

// ───────── Comandi ─────────
$('prev').onclick = () => { month = shift(month, -1); load(); };
$('next').onclick = () => { month = shift(month, 1); load(); };
$('today').onclick = () => { month = null; load(); };
$('q').oninput = (e) => { filter.q = e.target.value; if (s) renderTable(); };
document.querySelectorAll('#kind input').forEach((r) => { r.onchange = () => { filter.kind = r.value; if (s) renderTable(); }; });
$('places-more').onclick = () => { showAllPlaces = !showAllPlaces; renderPlaces(); };

// ───────── Nuova operazione ─────────
const form = $('add');
function paintFormType() {
  const type = form.type.value;
  $('place-label').textContent = type === 'in' ? 'Da dove arriva' : 'Dove';
  form.description.placeholder = type === 'in' ? 'stipendio, rimborso Luca…' : 'bar, benzina, Esselunga…';
  $('cat-list').replaceChildren(...(me?.categories[type] ?? []).map((c) => el('option', { value: c })));
}
form.querySelectorAll('input[name="type"]').forEach((r) => { r.onchange = paintFormType; });
form.onsubmit = async (e) => {
  e.preventDefault();
  const msg = $('add-msg');
  msg.className = 'add-msg';
  msg.textContent = '';
  const data = Object.fromEntries(new FormData(form));
  try {
    const r = await call('POST', '/api/transactions', data);
    msg.className = 'add-msg ok';
    msg.replaceChildren(`Aggiunta: ${data.type === 'in' ? 'entrata' : 'uscita'} di ${data.amount} € → ${r.category}.`);
    if (r.needsCategory) msg.append(' Luogo nuovo: ', el('a', { href: './impostazioni.html#luoghi' }, 'scegli la sua categoria'), '.');
    form.amount.value = ''; form.description.value = ''; form.category.value = '';
    month = form.date.value.slice(0, 7);
    await load();
  } catch (err) { msg.className = 'add-msg error'; msg.textContent = err.message; }
};

mountShell().then((m) => { me = m; paintFormType(); }).catch(() => {});
load();
