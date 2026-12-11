// Scadenze e spese ricorrenti: bollette, abbonamenti, rate, versamenti.
import { $, el, eur, eurRound, monthLabel } from './lib.js';
import { call, euro, formDialog, mountShell, toast } from './shell.js';
import { isLocal, openIcs, recurringIcs } from './ics.js';

const main = $('main');
let D = null;
let month = null;
const shift = (m, d) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + d, 1)).toISOString().slice(0, 7);
const MON = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const EVERY = { week: ['settimana', 'settimane'], month: ['mese', 'mesi'], year: ['anno', 'anni'] };
const everyText = (r) => (r.every === 1 ? `ogni ${EVERY[r.unit][0]}` : `ogni ${r.every} ${EVERY[r.unit][1]}`);
const btn = (label, fn, cls = 'btn') => { const b = el('button', { class: cls, type: 'button' }, label); b.onclick = fn; return b; };
const DAYS = (a, b) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

function whenText(due) {
  const n = DAYS(due, D.asOf);
  if (n < 0) return n === -1 ? 'ieri' : `${-n} giorni fa`;
  if (n === 0) return 'oggi';
  if (n === 1) return 'domani';
  return n <= 7 ? `tra ${n} giorni` : null;
}

function recDialog(r) {
  formDialog({
    title: r ? `Modifica "${r.name}"` : 'Nuova scadenza',
    intro: r ? null : isLocal()
      ? "Poi tocca «Calendario» per ricevere l'avviso dall'iPhone il giorno della scadenza."
      : 'Il giorno della scadenza il bot ti chiede se hai pagato: registra la spesa solo quando confermi.',
    submit: r ? 'Salva' : 'Aggiungi',
    fields: [
      { name: 'name', label: 'Nome', required: true, value: r?.name ?? '', placeholder: 'Bolletta luce, Spotify, Rata auto…', max: 80 },
      { name: 'amount', label: 'Importo (€)', money: true, required: true, value: r ? euro(r.cents) : '', placeholder: '62' },
      { name: 'every', label: 'Ogni quanto', type: 'number', value: r?.every ?? 1, step: 1 },
      { name: 'unit', label: 'Unità', options: [['month', 'mesi'], ['week', 'settimane'], ['year', 'anni']], value: r?.unit ?? 'month' },
      { name: 'nextDate', label: r ? 'Prossima scadenza' : 'Prima scadenza', type: 'date', required: true, value: r?.nextDate ?? D.asOf },
      { name: 'target', label: 'Cos\'è', options: [['', 'Una spesa (uscita)'], ...D.pots.map((p) => [p.id, `Versamento in ${p.kind === 'pocket' ? 'pocket' : 'risparmi'}: ${p.name}`])], value: r?.potId ?? '' },
      { name: 'place', label: 'Luogo della spesa (decide la categoria)', value: r?.place ?? '', placeholder: 'luce, spotify, assicurazione auto…', hint: 'Vuoto = il nome. Non serve per i versamenti.' },
    ],
    danger: r ? { label: 'Elimina', confirm: `Eliminare "${r.name}"? Le spese già registrate restano.`, onClick: async () => { await call('DELETE', `/api/recurring/${r.id}`); await load(); } } : null,
    onSubmit: async (d) => {
      const body = { name: d.name, amount: d.amount, every: Number(d.every || 1), unit: d.unit, nextDate: d.nextDate, potId: d.target ? Number(d.target) : null, place: d.place || d.name };
      if (r) await call('PATCH', `/api/recurring/${r.id}`, body);
      else await call('POST', '/api/recurring', body);
      await load();
    },
  });
}

async function settle(item, paid) {
  try {
    await call('POST', `/api/recurring/${item.id}/settle`, { paid, due: item.due });
    toast(paid ? `${item.name}: ${item.potId ? 'versamento registrato' : 'spesa registrata'}` : `${item.name}: saltata questa volta`);
    await load();
  } catch (e) { toast(e.message); }
}

function render() {
  const t = D.totals;
  const share = t.due ? Math.round((t.paid / t.due) * 100) : 0;
  const prog = el('i');
  prog.style.width = `${share}%`;
  const monthly = D.all.filter((r) => r.active).reduce((a, r) => a + r.monthly, 0);
  const nav = el('nav', { class: 'month-nav', 'aria-label': 'Mese' },
    btn('‹', () => { month = shift(D.month, -1); load(); }, 'btn icon'),
    el('h1', {}, monthLabel(D.month)),
    btn('›', () => { month = shift(D.month, 1); load(); }, 'btn icon'));
  nav.firstChild.setAttribute('aria-label', 'Mese precedente');
  nav.lastChild.setAttribute('aria-label', 'Mese successivo');
  // scadenze rimaste aperte dai mesi prima: in cima, in ritardo
  const older = D.month === D.asOf.slice(0, 7) ? D.upcoming.filter((u) => u.due < `${D.month}-01`).map((u) => ({ ...u, status: 'late' })) : [];
  const items = [...older, ...D.items];
  const nextOpen = new Map();
  for (const it of items) if ((it.status === 'open' || it.status === 'late') && !nextOpen.has(it.id)) nextOpen.set(it.id, it.due);

  main.replaceChildren(
    el('div', { class: 'intro' },
      el('div', {}, el('h1', {}, 'Scadenze e ricorrenti'), el('p', {}, isLocal()
        ? "Bollette, abbonamenti, rate e versamenti. Con «Calendario» l'iPhone ti avvisa il giorno stabilito; qui segni «Pagato» e la spesa si registra."
        : 'Bollette, abbonamenti, rate e versamenti. Il giorno stabilito il bot ti chiede se hai pagato e registra solo quando confermi.')),
      el('div', { class: 'tools' }, btn('Nuova scadenza', () => recDialog(), 'btn primary'))),
    el('section', { class: 'panel' },
      el('div', { class: 'panel-head' }, nav, el('span', { class: 'aside' }, `in media ${eurRound(monthly)} al mese di spese fisse`)),
      el('div', { class: 'strip in-panel' },
        el('div', {}, `Previste a ${monthLabel(D.month).split(' ')[0].toLowerCase()}`, el('b', {}, eur(t.due))),
        el('div', {}, 'Già pagate', el('b', {}, eur(t.paid))),
        el('div', {}, 'Ancora da pagare', el('b', {}, eur(t.open)))),
      el('div', { class: 'prog', 'aria-hidden': 'true' }, prog)),
    el('div', { class: 'duo' },
      el('section', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h2', {}, 'Nel mese')),
        items.length
          ? el('ul', { class: 'tl' }, ...items.map((it) => {
            const [y, m, d] = it.due.split('-');
            const when = it.status === 'open' || it.status === 'late' ? whenText(it.due) : null;
            // si segna solo la prossima scadenza aperta di ogni voce (anche in anticipo, entro una settimana)
            const canSettle = nextOpen.get(it.id) === it.due && DAYS(it.due, D.asOf) <= 7;
            return el('li', { class: `st-${it.status}` },
              el('span', { class: 'dd' }, el('b', {}, Number(d)), MON[Number(m) - 1], y !== D.asOf.slice(0, 4) ? ` ${y}` : ''),
              el('span', { class: 'what' }, it.name,
                el('small', { class: 'blk muted' }, [everyText(it), it.potName ? `va in ${it.potName}` : null, when].filter(Boolean).join(', '))),
              el('span', { class: 'right' },
                el('b', {}, eur(it.cents)),
                it.status === 'paid' ? el('span', { class: 'st ok' }, 'pagato')
                  : it.status === 'skipped' ? el('span', { class: 'st' }, 'saltato')
                    : canSettle ? el('span', { class: 'acts' }, btn('Pagato', () => settle(it, true), 'btn small primary'), btn('Salta', () => settle(it, false), 'btn small'))
                      : el('span', { class: `st${it.status === 'late' ? ' late' : ''}` }, it.status === 'late' ? 'in ritardo' : 'da pagare')));
          }))
          : el('p', { class: 'empty' }, 'Nessuna scadenza in questo mese.')),
      el('section', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h2', {}, 'Tutte le ricorrenti')),
        D.all.length
          ? el('div', { class: 'table-wrap' }, el('table', { class: 'tx' },
            el('thead', {}, el('tr', {}, el('th', {}, 'Voce'), el('th', {}, 'Ogni'), el('th', { class: 'num' }, 'Importo'), el('th', {}, 'Prossima'), el('th', {}, el('span', { class: 'sr' }, 'Azioni')))),
            el('tbody', {}, ...D.all.map((r) => el('tr', {},
              el('td', { class: 'place' }, r.name, r.potName ? el('small', { class: 'blk muted' }, `versamento in ${r.potName}`) : null),
              el('td', {}, everyText(r).replace('ogni ', '')),
              el('td', { class: 'num' }, eur(r.cents)),
              el('td', {}, `${Number(r.nextDate.slice(8))} ${MON[Number(r.nextDate.slice(5, 7)) - 1]}`),
              el('td', { class: 'acts' }, isLocal() ? btn('Calendario', () => openIcs(recurringIcs(r), 'scadenza'), 'btn small') : null,
                btn('Modifica', () => recDialog(r), 'btn small')))))))
          : el('div', { class: 'empty' },
            el('p', {}, 'Ancora nessuna ricorrente. Aggiungi affitto, bollette, abbonamenti o un versamento mensile negli investimenti.'),
            btn('Aggiungi la prima', () => recDialog(), 'btn primary')))));
}

async function load() {
  D = await call('GET', `/api/recurring${month ? `?month=${month}` : ''}`);
  month = D.month;
  render();
}

mountShell();
load().catch((e) => toast(e.message));
