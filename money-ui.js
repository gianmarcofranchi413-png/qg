// Pezzi comuni di Pocket e Risparmi: barra stile gioco, schede, finestre per versare, spendere, spostare.
import { el, eur, eurRound } from './lib.js';
import { call, euro, formDialog, toast } from './shell.js';

export const LEVELS = [25, 50, 75, 100];
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const DAY = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long' });
export const dateLabel = (iso) => DAY.format(new Date(`${iso}T12:00:00Z`));

/** Barra con tacche al 25/50/75/100, livello e quanto manca al prossimo. */
export function gameBar(balance, goal, label) {
  const p = Math.min(100, pct(balance, goal));
  const fill = el('div', { class: 'fill' });
  fill.style.width = `calc(${p}% - ${p ? 3 : 0}px)`;
  return el('div', { class: 'track', role: 'progressbar', 'aria-valuenow': p, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': `${label}: ${p}% dell'obiettivo` },
    fill,
    ...LEVELS.map((t) => {
      const n = el('span', { class: `notch${balance >= (goal * t) / 100 ? ' on' : ''}${t === 100 ? ' end' : ''}` }, el('b', {}, t));
      n.style.left = `${t}%`;
      return n;
    }));
}

export function levelOf(balance, goal) { return goal ? LEVELS.filter((t) => balance >= (goal * t) / 100).length : 0; }

export function goalFooter(balance, goal, reachedAt) {
  const lv = levelOf(balance, goal);
  if (lv >= 4) return el('div', { class: 'gf' }, el('span', {}, reachedAt ? `Obiettivo raggiunto il ${dateLabel(reachedAt)}` : 'Obiettivo raggiunto'), el('b', {}, 'Spendilo o alza l\'asticella'));
  const next = (goal * LEVELS[lv]) / 100;
  return el('div', { class: 'gf' }, el('span', {}, `${pct(balance, goal)}%`),
    el('span', {}, `${lv === 3 ? 'Obiettivo' : `Livello ${lv + 1}`} tra `, el('b', {}, eurRound(Math.ceil(next - balance)))));
}

export const lvChip = (balance, goal) => el('span', { class: 'lv px', 'aria-label': `Livello ${levelOf(balance, goal)}` }, levelOf(balance, goal) >= 4 ? 'MAX' : `LV ${levelOf(balance, goal)}`);

/** Coriandoli: animati solo la prima volta che vedi l'obiettivo raggiunto. */
export function confetti(id) {
  const box = el('div', { class: 'confetti', 'aria-hidden': 'true' });
  const spots = [[62, 14], [70, 30], [78, 10], [86, 26], [93, 12], [56, 34], [74, 44], [90, 42], [82, 52]];
  for (const [x, y] of spots) {
    const i = el('i');
    i.style.left = `${x}%`; i.style.top = `${y}px`; i.style.setProperty('--dx', `${(50 - x) * 2}px`);
    box.append(i);
  }
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem('qg-won') || '[]'); } catch { /* facoltativo */ }
  if (!seen.includes(id)) {
    box.classList.add('burst');
    try { localStorage.setItem('qg-won', JSON.stringify([...seen, id].slice(-50))); } catch { /* facoltativo */ }
  }
  return box;
}

const MOVE = { start: 'soldi che avevi già', deposit: 'versamento', back: 'rientro al disponibile', spend: 'spesa', move: 'spostamento', buy: 'acquisto', sell: 'vendita' };
export function movesList(moves) {
  if (!moves?.length) return null;
  return el('ul', { class: 'moves' }, ...moves.slice(0, 3).map((m) =>
    el('li', {}, el('span', { class: 'what' }, `${dateLabel(m.date)}, ${MOVE[m.kind] ?? m.kind}${m.note ? `: ${m.note}` : ''}`),
      el('b', { class: m.cents > 0 ? 'in-t' : '' }, `${m.cents > 0 ? '+' : '−'}${eur(Math.abs(m.cents))}`))));
}

// ───────── Finestre ─────────
/** Da dove arrivano i soldi: dal disponibile o da prima (già da parte, mai registrati nell'app). */
export const FROM_FIELD = {
  name: 'from', label: 'Da dove arrivano',
  options: [['', 'Dal disponibile (li sposto adesso)'], ['existing', 'Li avevo già da parte']],
  hint: '"Già da parte" = soldi che avevi prima di usare l\'app. Entrano qui e nel patrimonio, il disponibile non cambia.',
};

export function depositDialog(pot, done, holdings = []) {
  formDialog({
    title: `Versa in "${pot.name}"`, intro: 'Dal disponibile, oppure soldi che avevi già da parte.', submit: 'Versa',
    fields: [
      { name: 'amount', label: 'Quanto (€)', money: true, required: true, placeholder: '100' },
      FROM_FIELD,
      holdings.length ? { name: 'holdingId', label: 'Dove li metti', options: [['', 'Senza posizione'], ...holdings.map((h) => [h.id, h.name])] } : null,
    ].filter(Boolean),
    onSubmit: async (d) => {
      const r = await call('POST', `/api/pots/${pot.id}/deposit`, d);
      if (r.crossed?.length) toast(r.crossed.includes(100) ? `🏆 Obiettivo "${pot.name}" raggiunto!` : `⭐ "${pot.name}" ha superato il ${r.crossed.at(-1)}%`, 6000);
      await done();
    },
  });
}
export function spendDialog(pot, done) {
  formDialog({
    title: `Spendi da "${pot.name}"`, intro: 'Diventa un\'uscita normale (con la sua categoria), pagata con i soldi di qui.', submit: 'Registra la spesa',
    fields: [
      { name: 'amount', label: 'Quanto (€)', money: true, required: true, placeholder: '50' },
      { name: 'place', label: 'Dove', required: true, placeholder: 'hotel, Decathlon…' },
    ],
    onSubmit: async (d) => {
      const r = await call('POST', `/api/pots/${pot.id}/spend`, d);
      toast(`Spesa registrata in ${r.category}${r.needsCategory ? '. Luogo nuovo: scegli la categoria in Impostazioni' : ''}`);
      await done();
    },
  });
}
export function backDialog(pot, done) {
  formDialog({
    title: `Riporta da "${pot.name}"`, intro: 'I soldi tornano nel disponibile. Non è una spesa.', submit: 'Riporta',
    fields: [{ name: 'amount', label: 'Quanto (€)', money: true, required: true, value: pot.balance > 0 ? euro(pot.balance) : '' }],
    onSubmit: async (d) => { await call('POST', `/api/pots/${pot.id}/back`, d); await done(); },
  });
}
/** Spostare soldi tra disponibile, pocket e risparmi. */
export function transferDialog(places, done, from = '') {
  const opts = [['', 'Disponibile'], ...places.map((p) => [p.id, `${p.kind === 'pocket' ? 'Pocket' : 'Risparmi'}: ${p.name}`])];
  formDialog({
    title: 'Sposta soldi', intro: 'Tra disponibile, pocket e risparmi. Non crea né entrate né spese.', submit: 'Sposta',
    fields: [
      { name: 'from', label: 'Da', options: opts, value: from },
      { name: 'to', label: 'A', options: opts, value: from === '' && places[0] ? places[0].id : '' },
      { name: 'amount', label: 'Quanto (€)', money: true, required: true },
    ],
    onSubmit: async (d) => { await call('POST', '/api/transfer', d); await done(); },
  });
}
export function potDialog({ kind, pot, done }) {
  const what = kind === 'pocket' ? 'pocket' : 'sottosezione';
  formDialog({
    title: pot ? `Modifica "${pot.name}"` : kind === 'pocket' ? 'Nuovo pocket' : 'Nuova sottosezione dei risparmi',
    submit: pot ? 'Salva' : 'Crea',
    fields: [
      { name: 'name', label: 'Nome', required: true, value: pot?.name ?? '', placeholder: kind === 'pocket' ? 'Vacanza, Regali, Bici…' : 'Fondo pensione, Casa…', max: 60 },
      { name: 'goal', label: 'Obiettivo (€), facoltativo', money: true, value: pot?.goal ? euro(pot.goal) : '', placeholder: '1200', hint: 'Con un obiettivo compare la barra con i livelli.' },
    ],
    danger: pot && !pot.role ? {
      label: `Elimina ${what}`,
      confirm: pot.balance ? `Eliminare "${pot.name}"? I ${eur(pot.balance)} rimasti tornano nel disponibile.` : `Eliminare "${pot.name}"?`,
      onClick: async () => { await call('DELETE', `/api/pots/${pot.id}`); await done(); },
    } : null,
    onSubmit: async (d) => {
      if (pot) await call('PATCH', `/api/pots/${pot.id}`, { name: d.name, goal: d.goal || null });
      else await call('POST', '/api/pots', { kind, name: d.name, goal: d.goal || null });
      await done();
    },
  });
}
