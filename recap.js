// Recap annuale: quanto hai speso, dove e in che categorie, mese per mese, confronto con l'anno prima.
import { $, el, svg, eur, eurRound, plural } from './lib.js';
import { call, cap, mountShell, toast } from './shell.js';

const main = $('main');
let R = null;
let year = Number(new URLSearchParams(location.search).get('anno')) || null;
let placesBy = 'total';
const open = new Set();
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const btn = (label, fn, cls = 'btn') => { const b = el('button', { class: cls, type: 'button' }, label); b.onclick = fn; return b; };
const DATE = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });

function monthsChart() {
  const w = 1000, h = 150, slot = w / 12, bw = (slot - 26) / 2;
  const max = Math.max(...R.months.map((m) => Math.max(m.expense, m.income)), 1);
  const cur = R.asOf.slice(0, 7);
  const v = svg('svg', { viewBox: `0 0 ${w} ${h + 18}`, class: 'ychart', role: 'img', 'aria-label': `Entrate e uscite mese per mese nel ${R.year}` });
  R.months.forEach((m, i) => {
    const a = svg('a', { href: `./entrate.html?mese=${m.month}` });
    [['income', 'var(--in)'], ['expense', 'var(--out)']].forEach(([k, fill], j) => {
      const bh = m[k] ? Math.max(3, (m[k] / max) * h) : 0;
      const r = svg('rect', { x: i * slot + 12 + j * (bw + 2), y: h - bh, width: bw, height: bh, rx: 3, fill, opacity: m.month === cur ? '.5' : '1' });
      r.append(svg('title', {}, `${cap(MESI[i])}: entrate ${eur(m.income)}, uscite ${eur(m.expense)}. Apri il mese`));
      a.append(r);
    });
    v.append(a, svg('text', { x: i * slot + slot / 2, y: h + 14, class: 'tick', 'text-anchor': 'middle' }, MESI[i].slice(0, 3)));
  });
  return v;
}

function catRows(list, type) {
  const max = Math.max(...list.map((c) => c.total), 1);
  const total = list.reduce((a, c) => a + c.total, 0);
  return el('ul', { class: 'rows' }, ...list.map((c) => {
    const id = `${type}|${c.category}`;
    const expanded = open.has(id);
    const bar = el('span', { class: `row-bar ${type === 'in' ? 'in' : ''}` });
    bar.style.width = `${Math.max(2, (c.total / max) * 100)}%`;
    let cmp = null;
    if (type === 'out' && c.prev) {
      const d = pct(c.total - c.prev, c.prev);
      cmp = el('span', { class: d > 0 ? 'out-t' : d < 0 ? 'in-t' : '' }, d === 0 ? 'come il ' + (R.year - 1) : `${d > 0 ? '+' : '−'}${Math.abs(d)}% sul ${R.year - 1}`);
    }
    const b = el('button', { type: 'button', class: 'row', 'aria-expanded': expanded },
      el('span', { class: 'row-name' }, el('span', { class: 'chev', 'aria-hidden': 'true' }, '▶'), c.category),
      el('span', { class: 'row-amt' }, eur(c.total)),
      el('span', { class: 'row-track', 'aria-hidden': 'true' }, bar),
      el('span', { class: 'row-meta' }, `${pct(c.total, total)}% delle ${type === 'in' ? 'entrate' : 'uscite'}, ${plural(c.n, 'volta', 'volte')}`),
      el('span', { class: 'row-meta end' }, cmp));
    b.onclick = () => { expanded ? open.delete(id) : open.add(id); render(); };
    return el('li', {}, b, expanded ? el('div', { class: `drill ${type}` },
      ...c.places.map((p) => el('div', { class: 'drill-row static' }, el('span', {}, cap(p.name), el('small', {}, plural(p.n, 'volta', 'volte'))), el('b', {}, eur(p.total))))) : null);
  }));
}

function placeRows() {
  const list = placesBy === 'total' ? R.placesByTotal : R.placesByCount;
  const max = Math.max(...list.map((p) => (placesBy === 'total' ? p.total : p.n)), 1);
  return el('ul', { class: 'rows' }, ...list.slice(0, 10).map((p, i) => {
    const bar = el('span', { class: 'row-bar place' });
    bar.style.width = `${Math.max(2, ((placesBy === 'total' ? p.total : p.n) / max) * 100)}%`;
    return el('li', {}, el('div', { class: 'row static' },
      el('span', { class: 'row-name' }, el('span', { class: 'rank' }, i + 1), cap(p.name), el('span', { class: 'cat' }, p.category)),
      el('span', { class: 'row-amt' }, placesBy === 'total' ? eur(p.total) : plural(p.n, 'volta', 'volte')),
      el('span', { class: 'row-track', 'aria-hidden': 'true' }, bar),
      el('span', { class: 'row-meta' }, placesBy === 'total' ? plural(p.n, 'volta', 'volte') : eur(p.total)),
      el('span', { class: 'row-meta end' }, `${eurRound(p.total / p.n)} in media`)));
  }));
}

function render() {
  const t = R.totals;
  const f = R.facts;
  const thisYear = Number(R.asOf.slice(0, 4));
  const nav = el('nav', { class: 'month-nav', 'aria-label': 'Anno' },
    btn('‹', () => { year = R.year - 1; load(); }, 'btn icon'),
    el('h1', {}, String(R.year)),
    btn('›', () => { year = R.year + 1; load(); }, 'btn icon'));
  nav.firstChild.setAttribute('aria-label', 'Anno precedente');
  nav.firstChild.disabled = R.year <= R.firstYear;
  nav.lastChild.setAttribute('aria-label', 'Anno successivo');
  nav.lastChild.disabled = R.year >= thisYear;
  const seg = el('div', { class: 'seg plain small-seg', role: 'group', 'aria-label': 'Ordina i luoghi' },
    ...[['total', 'Per totale'], ['count', 'Per volte']].map(([k, l]) => { const b = el('button', { type: 'button', class: placesBy === k ? 'on' : '', 'aria-pressed': placesBy === k }, l); b.onclick = () => { placesBy = k; render(); }; return b; }));
  const empty = !t.income && !t.expense;

  main.replaceChildren(...[
    el('div', { class: 'intro' }, nav, el('span', { class: 'aside muted' }, R.year === thisYear ? 'Dal 1 gennaio a oggi' : 'Tutto l\'anno')),
    empty ? el('section', { class: 'panel' }, el('p', { class: 'empty' }, `Nessuna operazione nel ${R.year}.`)) : el('div', { class: 'yr' },
      el('div', { class: 'yhero' },
        el('div', { class: 'ycard in' },
          el('p', { class: 'y' }, R.year === thisYear ? "Quest'anno hai guadagnato" : `Nel ${R.year} hai guadagnato`),
          el('p', { class: 'ybig' }, eurRound(t.income))),
        el('div', { class: 'ycard out' },
          el('p', { class: 'y' }, R.year === thisYear ? "Quest'anno hai speso" : `Nel ${R.year} hai speso`),
          el('p', { class: 'ybig' }, eurRound(t.expense))),
        el('div', { class: 'ysaved' },
          el('span', {}, t.saved >= 0 ? 'Messo da parte' : 'Speso più delle entrate'),
          el('b', { class: t.saved >= 0 ? 'in-t' : 'out-t' }, `${eurRound(Math.abs(t.saved))}${t.income ? `, il ${pct(Math.abs(t.saved), t.income)}%` : ''}`))),
      el('section', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h2', {}, 'In breve')),
        el('ul', { class: 'facts' },
          f.priciestMonth ? el('li', {}, 'Il mese più caro', el('b', {}, `${cap(MESI[Number(f.priciestMonth.month.slice(5)) - 1])}, ${eurRound(f.priciestMonth.expense)}`)) : null,
          f.mostVisited ? el('li', {}, 'Il luogo dove sei andato più spesso', el('b', {}, `${cap(f.mostVisited.name)}, ${plural(f.mostVisited.n, 'volta', 'volte')}`)) : null,
          f.biggest ? el('li', {}, 'La spesa singola più alta', el('b', {}, `${cap(f.biggest.description || f.biggest.category)}, ${eurRound(f.biggest.cents)}`), el('small', { class: 'muted' }, ` il ${DATE.format(new Date(`${f.biggest.date}T12:00:00Z`))}`)) : null))),
    empty ? null : el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h2', {}, 'Entrate e uscite mese per mese'), el('span', { class: 'aside' }, el('i', { class: 'key in' }), ' entrate ', el('i', { class: 'key out' }), ' uscite · tocca un mese')), monthsChart()),
    empty ? null : el('div', { class: 'duo' },
      el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h2', {}, 'Dove hai speso di più'), seg), placeRows()),
      el('div', { class: 'stack' },
        el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h2', {}, 'Uscite per categoria'), el('span', { class: 'aside' }, 'tocca per vedere i luoghi')), catRows(R.byCategory, 'out')),
        R.incomeByCategory.length ? el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h2', {}, 'Da dove sono arrivate le entrate')), catRows(R.incomeByCategory, 'in')) : null)),
  ].filter(Boolean));
}

async function load() {
  R = await call('GET', `/api/recap${year ? `?year=${year}` : ''}`);
  year = R.year;
  render();
}

mountShell();
load().catch((e) => toast(e.message));
