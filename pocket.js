// Pocket e obiettivi: soldi messi da parte per spese vicine, con barre stile gioco.
import { $, el, eur } from './lib.js';
import { call, mountShell, toast } from './shell.js';
import {
  backDialog, confetti, depositDialog, gameBar, goalFooter, lvChip, movesList, potDialog, spendDialog, transferDialog,
} from './money-ui.js';

const main = $('main');
let data = null;
let savings = [];

function card(p) {
  const won = p.goal && p.balance >= p.goal;
  const btn = (label, fn) => { const b = el('button', { class: 'btn', type: 'button' }, label); b.onclick = fn; return b; };
  return el('article', { class: `goal${won ? ' won' : ''}` },
    won ? confetti(`pot-${p.id}-${p.goal}`) : null,
    el('div', { class: 'gh' }, el('h3', {}, p.name), p.goal ? lvChip(p.balance, p.goal) : null),
    el('div', { class: 'amt' }, el('span', { class: 'big' }, eur(p.balance)), el('span', { class: 'muted' }, p.goal ? `di ${eur(p.goal)}` : 'pocket senza obiettivo')),
    p.goal ? gameBar(p.balance, p.goal, p.name) : el('p', { class: 'muted hint-s' }, 'Aggiungi un obiettivo per vedere la barra e i livelli.'),
    p.goal ? goalFooter(p.balance, p.goal, p.reachedAt) : null,
    el('div', { class: 'goal-actions' },
      btn('Versa', () => depositDialog(p, load)),
      p.balance > 0 ? btn('Spendi', () => spendDialog(p, load)) : null,
      p.balance > 0 ? btn('Riporta', () => backDialog(p, load)) : null,
      btn('Modifica', () => potDialog({ kind: 'pocket', pot: p, done: load }))),
    movesList(p.moves));
}

function render() {
  const list = data.pots;
  const total = list.reduce((a, p) => a + p.balance, 0);
  const goals = list.filter((p) => p.goal);
  const done = goals.filter((p) => p.balance >= p.goal).length;
  const month = new Date().toISOString().slice(0, 7);
  const monthIn = list.flatMap((p) => p.moves).filter((m) => m.cents > 0 && m.date.startsWith(month)).reduce((a, m) => a + m.cents, 0);
  const newBtn = el('button', { class: 'btn primary', type: 'button' }, 'Nuovo pocket');
  newBtn.onclick = () => potDialog({ kind: 'pocket', done: load });
  const moveBtn = el('button', { class: 'btn', type: 'button' }, 'Sposta soldi');
  moveBtn.onclick = () => transferDialog([...list, ...savings], load);
  main.replaceChildren(
    el('div', { class: 'intro' },
      el('div', {}, el('h1', {}, 'Pocket e obiettivi'), el('p', {}, `Soldi messi da parte per spese vicine. Non contano nel disponibile.${globalThis.QG_LOCAL ? '' : ' Dal bot: pocket vacanza +100.'}`)),
      el('div', { class: 'tools' }, moveBtn, newBtn)),
    el('div', { class: 'strip' },
      el('div', {}, 'Nei pocket', el('b', {}, eur(total))),
      el('div', {}, 'Obiettivi raggiunti', el('b', {}, goals.length ? `${done} di ${goals.length}` : '–')),
      el('div', {}, 'Versato questo mese', el('b', { class: monthIn ? 'in-t' : '' }, monthIn ? `+${eur(monthIn)}` : eur(0)))),
    list.length
      ? el('div', { class: 'goals' }, ...list.map(card))
      : el('section', { class: 'panel empty-state' },
        el('h2', {}, 'Nessun pocket, per ora'),
        el('p', { class: 'sub' }, 'Crea un pocket per una spesa in arrivo (vacanza, regali, assicurazione) e versaci un po\' alla volta. Con un obiettivo la barra sale di livello al 25, 50, 75 e 100%.'),
        (() => { const b = el('button', { class: 'btn primary', type: 'button' }, 'Crea il primo pocket'); b.onclick = () => potDialog({ kind: 'pocket', done: load }); return b; })()));
}

async function load() {
  const [p, s] = await Promise.all([call('GET', '/api/pots?kind=pocket'), call('GET', '/api/pots?kind=saving')]);
  data = p;
  savings = s.pots;
  render();
}

mountShell();
load().catch((e) => toast(e.message));
