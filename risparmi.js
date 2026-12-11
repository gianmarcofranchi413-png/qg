// Risparmi: patrimonio totale, conto d'emergenza, investimenti e sottosezioni aggiunte.
import { $, el, svg, eur, eurRound, shortMonth } from './lib.js';
import { call, euro, formDialog, mountShell, toast } from './shell.js';
import {
  FROM_FIELD, backDialog, confetti, dateLabel, depositDialog, gameBar, goalFooter, lvChip, movesList, potDialog, spendDialog, transferDialog,
} from './money-ui.js';

const main = $('main');
let W = null;      // /api/wealth
let S = null;      // /api/pots?kind=saving
let pockets = [];
const pct = (a, b) => (b ? (a / b) * 100 : 0);
const signed = (c) => `${c < 0 ? '−' : c > 0 ? '+' : ''}${eur(Math.abs(c))}`;
const pctText = (a, b) => (b ? `${a < 0 ? '−' : '+'}${Math.abs(pct(a, b)).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%` : '');
const btn = (label, fn, cls = 'btn') => { const b = el('button', { class: cls, type: 'button' }, label); b.onclick = fn; return b; };
const num = (n) => Number(n).toLocaleString('it-IT', { maximumFractionDigits: 4 });

// ───────── Patrimonio ─────────
function lineChart(series) {
  const w = 320, h = 130, pad = 6;
  const vals = series.map((p) => p.total);
  const min = Math.min(...vals, 0), max = Math.max(...vals, 1);
  const x = (i) => pad + (i * (w - pad * 2)) / Math.max(1, series.length - 1);
  const y = (v) => h - 22 - ((v - min) / (max - min || 1)) * (h - 34);
  const pts = series.map((p, i) => `${x(i)},${y(p.total)}`);
  const v = svg('svg', { viewBox: `0 0 ${w} ${h}`, width: '100%', height: h, role: 'img', 'aria-label': `Patrimonio negli ultimi 12 mesi, da ${eurRound(vals[0])} a ${eurRound(vals.at(-1))}` });
  [h - 22, (h - 22 + 12) / 2, 12].forEach((gy) => v.append(svg('line', { x1: 0, x2: w, y1: gy, y2: gy, class: 'grid' })));
  v.append(svg('path', { d: `M${pts.join(' L')} L${x(series.length - 1)},${h - 22} L${x(0)},${h - 22}Z`, fill: 'var(--in)', opacity: '.1' }));
  v.append(svg('path', { d: `M${pts.join(' L')}`, fill: 'none', stroke: 'var(--in)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
  v.append(svg('circle', { cx: x(series.length - 1), cy: y(vals.at(-1)), r: 4, fill: 'var(--in)' }));
  series.forEach((p, i) => { if (i % 3 === 0 || i === series.length - 1) v.append(svg('text', { x: x(i), y: h - 4, class: 'tick', 'text-anchor': i === series.length - 1 ? 'end' : i === 0 ? 'start' : 'middle' }, shortMonth(p.month))); });
  return v;
}

function patrimonio() {
  const parts = [
    ['Disponibile', W.available, 'var(--ink)'],
    ['Pocket', W.pocket, 'var(--oro)'],
    ...S.pots.map((p, i) => [p.name, p.value, ['var(--indaco)', 'var(--in)', '#6d8fd6', '#b06fc4', '#3aa0b5'][i % 5]]),
  ];
  const pos = parts.filter(([, v]) => v > 0);
  const bar = el('div', { class: 'comp', 'aria-hidden': 'true' }, ...pos.map(([, v, c]) => { const i = el('i'); i.style.flex = String(v); i.style.background = c; return i; }));
  const first = W.series[0]?.total ?? 0;
  const d = W.total - first;
  return el('section', { class: 'panel pat' },
    el('div', {},
      el('p', { class: 'lab' }, 'Patrimonio totale'),
      el('p', { class: 'big' }, eur(W.total)),
      el('p', { class: 'delta-line' }, el('b', { class: d >= 0 ? 'in-t' : 'out-t' }, signed(d)), ' negli ultimi 12 mesi'),
      pos.length ? bar : null,
      el('div', { class: 'leg' }, ...parts.map(([n, v, c]) => { const i = el('i'); i.style.background = c; return el('span', {}, i, `${n} `, el('b', {}, eurRound(v))); })),
      W.available < 0 ? el('p', { class: 'hint-s warn' }, 'Il disponibile è sotto zero: imposta quanto hai davvero sul conto in Impostazioni → Saldo disponibile.') : null),
    el('div', {}, lineChart(W.series), el('p', { class: 'hint-s' }, 'A fine mese. Gli investimenti contano al versato, l\'ultimo punto al valore stimato.')));
}

// ───────── Sottosezioni con posizioni (emergenza e le altre) ─────────
function holdingDialog(pot, h) {
  const invest = pot.role === 'invest';
  formDialog({
    title: h ? `Modifica "${h.name}"` : invest ? 'Nuova posizione in borsa' : 'Nuova posizione',
    intro: invest ? 'Con il ticker di Yahoo Finance (es. VWCE.DE, AAPL, BTC-EUR) il valore si aggiorna ogni settimana. Senza ticker scrivi il valore a mano.' : 'Dove sono i soldi: un conto deposito, un conto separato, una cassetta…',
    submit: h ? 'Salva' : 'Aggiungi',
    fields: [
      { name: 'name', label: 'Nome', required: true, value: h?.name ?? '', placeholder: invest ? 'ETF mondo' : 'Conto deposito' },
      { name: 'place', label: invest ? 'Broker (facoltativo)' : 'Banca (facoltativo)', value: h?.place ?? '', placeholder: invest ? 'Directa, Scalable…' : 'Banca X' },
      invest ? { name: 'ticker', label: 'Ticker Yahoo Finance', value: h?.ticker ?? '', placeholder: 'VWCE.DE', hint: 'Non lo sai? Scrivi il nome (es. vwce) e lo cerco io.' } : null,
      invest && h ? { name: 'units', label: 'Quote possedute', value: h.units ? String(h.units).replace('.', ',') : '', placeholder: '0' } : null,
      invest && h ? { name: 'manual', label: 'Valore a mano (€), se non c\'è il prezzo', money: true, value: h.manualCents != null ? euro(h.manualCents) : '' } : null,
    ].filter(Boolean),
    danger: h ? { label: 'Elimina', confirm: `Eliminare "${h.name}"? I movimenti restano nel totale della sezione.`, onClick: async () => { await call('DELETE', `/api/holdings/${h.id}`); await load(); } } : null,
    onSubmit: async (d) => {
      if (invest && d.ticker && !/[.\-=]|^[A-Z]{1,5}$/.test(d.ticker.trim())) {
        const r = await call('GET', `/api/symbol?q=${encodeURIComponent(d.ticker)}`);
        if (!r.symbol) throw new Error(`Non trovo "${d.ticker}" su Yahoo Finance: scrivi il ticker esatto o lascia vuoto.`);
        toast(`Trovato: ${r.symbol}, ${r.name}`);
        d.ticker = r.symbol;
      }
      const body = { name: d.name, place: d.place };
      if (invest) { body.ticker = d.ticker?.trim() || null; if (h) { body.units = d.units || 0; body.manual = d.manual || null; } }
      if (h) await call('PATCH', `/api/holdings/${h.id}`, body);
      else await call('POST', `/api/pots/${pot.id}/holdings`, body);
      if (invest && body.ticker && body.ticker !== h?.ticker) await call('POST', '/api/prices/update').catch(() => {});
      await load();
    },
  });
}

function tradeDialog(pot, h, kind) {
  formDialog({
    title: `${kind === 'buy' ? 'Compra' : 'Vendi'} ${h.name}`,
    intro: kind === 'buy' ? 'I soldi escono dal disponibile e vanno negli investimenti.' : 'Il ricavato torna nel disponibile.',
    submit: kind === 'buy' ? 'Registra acquisto' : 'Registra vendita',
    fields: [
      { name: 'units', label: 'Quote', required: true, placeholder: '2' },
      { name: 'amount', label: kind === 'buy' ? 'Totale pagato (€)' : 'Totale incassato (€)', money: true, required: true, placeholder: '340' },
      kind === 'buy' ? {
        ...FROM_FIELD, label: 'Le quote',
        options: [['', 'Le compro adesso (dal disponibile)'], ['existing', 'Le avevo già']],
        hint: '"Le avevo già" = quote comprate prima di usare l\'app: scrivi quanto le hai pagate in tutto. Il disponibile non cambia.',
      } : null,
    ].filter(Boolean),
    onSubmit: async (d) => { await call('POST', `/api/holdings/${h.id}/${kind}`, { ...d, potId: pot.id }); await load(); },
  });
}

function savingCard(p) {
  const won = p.goal && p.balance >= p.goal;
  const emergency = p.role === 'emergency';
  const suggestion = emergency && S.avgExpense ? S.avgExpense * 6 : 0;
  return el('article', { class: `goal${won ? ' won' : ''}` },
    won ? confetti(`sav-${p.id}-${p.goal}`) : null,
    el('div', { class: 'gh' }, el('h3', {}, emergency ? 'Fondo di sicurezza' : p.name), p.goal ? lvChip(p.balance, p.goal) : null),
    el('div', { class: 'amt' }, el('span', { class: 'big' }, eur(p.balance)), el('span', { class: 'muted' }, p.goal ? `di ${eur(p.goal)}` : 'nessun obiettivo')),
    p.goal ? gameBar(p.balance, p.goal, p.name) : null,
    p.goal ? goalFooter(p.balance, p.goal, p.reachedAt) : null,
    p.holdings.length ? el('ul', { class: 'pos' }, ...p.holdings.map((h) => el('li', {},
      el('span', {}, h.name, h.place ? el('span', { class: 'muted' }, ` ${h.place}`) : null, ' ', btn('modifica', () => holdingDialog(p, h), 'linkbtn')),
      el('b', {}, eur(h.value))))) : null,
    emergency ? el('p', { class: 'hint-box' }, suggestion
      ? `Suggerimento: 6 mesi delle tue spese medie fanno ${eurRound(suggestion)}.${p.goal ? ` Il tuo obiettivo è ${eurRound(p.goal)}.` : ' Usalo come obiettivo da Modifica.'}`
      : 'Quando avrai qualche mese di spese registrate ti suggerirò un obiettivo: 6 mesi di spese medie.') : null,
    el('div', { class: 'goal-actions' },
      btn('Versa', () => depositDialog(p, load, p.holdings)),
      p.balance > 0 ? btn('Riporta', () => backDialog(p, load)) : null,
      p.balance > 0 ? btn('Spendi', () => spendDialog(p, load)) : null,
      btn('+ Posizione', () => holdingDialog(p)),
      btn('Modifica', () => potDialog({ kind: 'saving', pot: p, done: load }))),
    movesList(p.moves));
}

// ───────── Investimenti ─────────
function weeklyBars(p) {
  const byDate = new Map();
  for (const h of p.holdings) for (const pt of h.history) byDate.set(pt.date, (byDate.get(pt.date) ?? 0) + pt.value);
  const pts = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12);
  if (pts.length < 2) return el('p', { class: 'hint-s' }, 'Il grafico settimanale si riempie da solo: ogni domenica alle 20:55 salvo il valore delle posizioni.');
  const w = 600, h = 90, bw = w / 12 - 10;
  const max = Math.max(...pts.map(([, v]) => v)), min = Math.min(...pts.map(([, v]) => v));
  const base = Math.max(0, min - (max - min) * 0.6);
  const v = svg('svg', { viewBox: `0 0 ${w} ${h + 16}`, width: '100%', height: h + 16, role: 'img', 'aria-label': `Valore degli investimenti nelle ultime ${pts.length} settimane, da ${eurRound(pts[0][1])} a ${eurRound(pts.at(-1)[1])}` });
  pts.forEach(([d, val], i) => {
    const bh = Math.max(3, ((val - base) / (max - base || 1)) * h);
    const r = svg('rect', { x: i * (w / 12) + 5, y: h - bh, width: bw, height: bh, rx: 3, fill: i === pts.length - 1 ? 'var(--ink)' : 'var(--in)' });
    r.append(svg('title', {}, `${dateLabel(d)}: ${eur(val)}`));
    v.append(r);
    if (i === 0 || i === pts.length - 1) v.append(svg('text', { x: i * (w / 12) + 5 + bw / 2, y: h + 13, class: 'tick', 'text-anchor': 'middle' }, dateLabel(d)));
  });
  return v;
}

function investPanel(p) {
  const prev = p.holdings.reduce((a, h) => a + (h.prevValue ?? h.value), 0);
  const weekD = p.value - prev;
  const lastPrice = p.holdings.filter((h) => h.priceAt).map((h) => h.priceAt).sort().at(-1);
  const update = btn('Aggiorna i prezzi adesso', async (e) => {
    e.target.disabled = true;
    try {
      const r = await call('POST', '/api/prices/update');
      toast(r.failed.length ? `Aggiornati ${r.updated}. Non riuscito: ${r.failed.map((f) => f.name).join(', ')} (${r.failed[0].error})` : `Prezzi aggiornati (${r.updated})`, 6000);
      await load();
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  return el('section', { class: 'panel' },
    el('div', { class: 'inv' },
      el('div', {}, 'Versato', el('b', {}, eur(p.balance))),
      el('div', {}, 'Valore stimato', el('b', {}, eur(p.value))),
      el('div', {}, 'Rendimento', el('b', { class: p.gain >= 0 ? 'in-t' : 'out-t' }, `${signed(p.gain)} (${pctText(p.gain, p.balance) || '0%'})`))),
    el('div', { class: 'panel-head mt' }, el('span', { class: 'aside' }, 'Valore a fine settimana, ultime 12 settimane'),
      prev && weekD ? el('span', { class: 'aside' }, 'Questa settimana ', el('b', { class: weekD >= 0 ? 'in-t' : 'out-t' }, pctText(weekD, prev))) : null),
    weeklyBars(p),
    p.holdings.length
      ? el('div', { class: 'table-wrap' }, el('table', { class: 'tx inv-t' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Posizione'), el('th', { class: 'num' }, 'Quote'), el('th', { class: 'num' }, 'Prezzo'), el('th', { class: 'num' }, 'Valore'), el('th', { class: 'num' }, 'Rendimento'), el('th', {}, el('span', { class: 'sr' }, 'Azioni')))),
        el('tbody', {}, ...p.holdings.map((h) => el('tr', {},
          el('td', { class: 'place' }, el('b', {}, h.ticker || h.name), el('small', { class: 'muted blk' }, [h.ticker ? h.name : null, h.place].filter(Boolean).join(', ') || 'senza ticker: valore a mano')),
          el('td', { class: 'num' }, h.units ? num(h.units) : '–'),
          el('td', { class: 'num' }, h.priceCents != null ? eur(h.priceCents) : '–'),
          el('td', { class: 'num' }, eur(h.value)),
          el('td', { class: `num ${h.gain >= 0 ? 'in-t' : 'out-t'}` }, h.versato ? pctText(h.gain, h.versato) : '–'),
          el('td', { class: 'acts' }, btn('Compra', () => tradeDialog(p, h, 'buy'), 'btn small'), h.units ? btn('Vendi', () => tradeDialog(p, h, 'sell'), 'btn small') : null, btn('Modifica', () => holdingDialog(p, h), 'btn small')))))))
      : el('p', { class: 'empty' }, `Nessuna posizione. Aggiungine una (es. ETF VWCE.DE) e registra gli acquisti${globalThis.QG_LOCAL ? '.' : '; dal bot: compra vwce 2 340.'}`),
    el('div', { class: 'goal-actions' }, btn('+ Posizione', () => holdingDialog(p)), p.holdings.some((h) => h.ticker) ? update : null, btn('Modifica sezione', () => potDialog({ kind: 'saving', pot: p, done: load }))),
    el('p', { class: 'hint-s' }, `Prezzi da Yahoo Finance${lastPrice ? `, aggiornati il ${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(lastPrice))}` : ''}. È una stima: il valore reale lo vedi dal broker.`));
}

function render() {
  const moveBtn = btn('Sposta soldi', () => transferDialog([...pockets, ...S.pots], load));
  const newBtn = btn('Nuova sottosezione', () => potDialog({ kind: 'saving', done: load }), 'btn primary');
  const sections = S.pots.map((p) => el('section', { class: 'sub-sec' },
    el('h2', { class: 'sec-title' }, p.role === 'emergency' ? "Conto d'emergenza" : p.name),
    p.role === 'invest' ? investPanel(p) : savingCard(p)));
  main.replaceChildren(
    el('div', { class: 'intro' },
      el('div', {}, el('h1', {}, 'Risparmi'), el('p', {}, `I soldi a lungo termine, fuori dal disponibile. Avevi già qualcosa da parte? Versa → "Li avevo già da parte".${globalThis.QG_LOCAL ? '' : ' Dal bot: risparmi emergenza +200 già.'}`)),
      el('div', { class: 'tools' }, moveBtn, newBtn)),
    patrimonio(),
    ...sections);
}

async function load() {
  const [w, s, pk] = await Promise.all([call('GET', '/api/wealth'), call('GET', '/api/pots?kind=saving'), call('GET', '/api/pots?kind=pocket')]);
  W = w; S = s; pockets = pk.pots;
  render();
}

mountShell();
load().catch((e) => toast(e.message));
