// Grafici in SVG/HTML senza librerie. Ogni funzione disegna in `host` alla larghezza corrente
// e viene richiamata al ridimensionamento. I colori arrivano solo da variabili CSS (style.css).
import {
  el, svg, eur, eurRound, signed, niceScale, axisLabel, monthName, monthLabel, shortMonth, dayLabel, plural,
  showTip, hideTip, tipAtElement,
} from './lib.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ───────────────────────── Ritmo di spesa ─────────────────────────
// Spesa accumulata giorno per giorno: mese scelto contro mese prima, proiezione e tetto delle entrate.
export function paceModel(s) {
  const days = s.daily.length;
  const elapsed = s.current ? Number(s.asOf.slice(8)) : days;
  let acc = 0;
  const cum = s.daily.slice(0, elapsed).map((d) => (acc += d.out));
  let pacc = 0;
  const prevCum = s.prevDaily.map((v) => (pacc += v));
  const spent = cum.at(-1) ?? 0;
  const canProject = s.current && elapsed >= 3 && elapsed < days && spent > 0;
  // Con un mese di confronto la proiezione segue il suo andamento (le spese a blocchi, come l'affitto,
  // non vengono moltiplicate per i giorni); senza, si ripiega sul ritmo medio.
  const prevTotal = prevCum.at(-1) ?? 0;
  const basis = prevTotal > 0 ? 'prev' : 'rate';
  const projected = !canProject ? null
    : basis === 'prev' ? spent + Math.max(0, prevTotal - prevCum[Math.min(elapsed, prevCum.length) - 1])
      : Math.round((spent / elapsed) * days);
  return { days, elapsed, cum, prevCum, spent, projected, basis, income: s.totals.income, prevName: monthName(s.compare.month), name: monthName(s.month) };
}

export function paceChart(host, s, { animate = false } = {}) {
  const P = paceModel(s);
  const W = Math.max(Math.round(host.clientWidth), 280);
  const narrow = W < 520;
  const H = narrow ? 250 : 300;
  const m = { l: 46, r: narrow ? 74 : 96, t: 14, b: 28 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const span = Math.max(P.days, P.prevCum.length);
  const hasPrev = (P.prevCum.at(-1) ?? 0) > 0;
  const top = Math.max(P.spent, hasPrev ? P.prevCum.at(-1) : 0, P.projected ?? 0, P.income, 100);
  const sc = niceScale(top * 1.03);
  const compact = sc.max / 100 >= 10000;
  const x = (d) => m.l + ((d - 1) / (span - 1)) * pw;
  const y = (v) => m.t + ph - (v / sc.max) * ph;
  const line = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)} ${y(v).toFixed(1)}`).join('');

  const root = svg('svg', {
    viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'pace', tabindex: 0, role: 'group',
    'aria-label': `Spesa accumulata in ${P.name}. Usa le frecce sinistra e destra per scorrere i giorni.`,
  });

  sc.ticks.forEach((t, i) => {
    root.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: i ? 'grid' : 'axis' }));
    root.append(svg('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'tick' }, axisLabel(t, compact)));
  });
  const xt = (narrow ? [1, 10, 20] : [1, 5, 10, 15, 20, 25]).filter((d) => d < span - 2).concat(span);
  xt.forEach((d) => root.append(svg('text', { x: x(d), y: H - 8, 'text-anchor': d === 1 ? 'start' : d === span ? 'end' : 'middle', class: 'tick' }, String(d))));

  // tetto: le entrate del mese
  if (P.income > 0) {
    const yi = y(P.income);
    root.append(svg('line', { x1: m.l, x2: W - m.r, y1: yi, y2: yi, class: 'ceiling' }));
    root.append(svg('text', { x: m.l + 4, y: yi - 7, class: 'tick strong' }, `Entrate ${eurRound(P.income)}`));
  }

  const dr = animate ? ' draw' : '';
  if (hasPrev) root.append(svg('path', { d: line(P.prevCum), class: `ln prev${dr}`, pathLength: 1 }));
  if (P.cum.length && P.spent > 0) root.append(svg('path', { d: line(P.cum), class: `ln now${dr}`, pathLength: 1 }));
  if (P.projected != null)
    root.append(svg('path', { d: `M${x(P.elapsed).toFixed(1)} ${y(P.spent).toFixed(1)}L${x(P.days).toFixed(1)} ${y(P.projected).toFixed(1)}`, class: `ln proj${animate ? ' late' : ''}` }));

  // etichette dirette alla fine delle linee (solo quelle che stanno senza toccarsi)
  const labels = [];
  const endNow = P.projected != null ? { d: P.days, v: P.projected, name: 'proiezione', pre: '≈ ' } : { d: P.elapsed, v: P.spent, name: P.name, pre: '' };
  if (P.spent > 0 || P.projected != null) labels.push({ ...endNow, y: y(endNow.v), main: true });
  if (hasPrev) labels.push({ d: P.prevCum.length, v: P.prevCum.at(-1), name: P.prevName, pre: '', y: y(P.prevCum.at(-1)) });
  if (labels.length === 2 && Math.abs(labels[0].y - labels[1].y) < 34) labels.pop();
  labels.forEach((l) => {
    const g = svg('g', { class: animate ? 'late' : '' });
    g.append(svg('text', { x: x(l.d) + 10, y: l.y - 1, class: 'endval' }, `${l.pre}${eurRound(l.v)}`));
    g.append(svg('text', { x: x(l.d) + 10, y: l.y + 13, class: 'tick' }, l.name));
    root.append(g);
  });
  if (P.spent > 0) {
    root.append(svg('circle', { cx: x(P.elapsed), cy: y(P.spent), r: 5, class: 'dot now' }));
    if (P.projected != null) root.append(svg('circle', { cx: x(P.days), cy: y(P.projected), r: 5, class: 'dot proj' }));
  }

  // lettura puntuale: la linea verticale si aggancia al giorno più vicino
  const cross = svg('g', { class: 'cross', visibility: 'hidden' });
  const vline = svg('line', { y1: m.t, y2: m.t + ph, class: 'vline' });
  const cNow = svg('circle', { r: 5, class: 'dot now' });
  const cPrev = svg('circle', { r: 5, class: 'dot prev' });
  cross.append(vline, cPrev, cNow);
  root.append(cross);

  const rows = (d) => {
    const out = [];
    let now = null;
    if (d <= P.elapsed && P.cum.length) { now = P.cum[d - 1]; out.push({ key: 'line', tone: 'out', label: P.name, value: eur(now) }); }
    else if (P.projected != null && d <= P.days)
      out.push({ key: 'dash', tone: 'out', label: 'proiezione', value: `≈ ${eurRound(P.spent + ((P.projected - P.spent) * (d - P.elapsed)) / (P.days - P.elapsed))}` });
    const pv = hasPrev && d <= P.prevCum.length ? P.prevCum[d - 1] : null;
    if (pv != null) out.push({ key: 'line', tone: 'ghost', label: P.prevName, value: eur(pv) });
    let note;
    if (now != null && pv != null) {
      const diff = now - pv;
      note = diff === 0 ? `Come ${P.prevName}` : `${eur(Math.abs(diff))} ${diff > 0 ? 'in più' : 'in meno'} di ${P.prevName}`;
    }
    return { title: d <= P.days ? dayLabel(s.month, d) : `Giorno ${d}`, rows: out, note };
  };
  const focusDay = (d, cx, cy) => {
    cross.setAttribute('visibility', 'visible');
    vline.setAttribute('x1', x(d)); vline.setAttribute('x2', x(d));
    const showNow = d <= P.elapsed && P.cum.length;
    cNow.setAttribute('visibility', showNow ? 'visible' : 'hidden');
    if (showNow) { cNow.setAttribute('cx', x(d)); cNow.setAttribute('cy', y(P.cum[d - 1])); }
    const showPrev = hasPrev && d <= P.prevCum.length;
    cPrev.setAttribute('visibility', showPrev ? 'visible' : 'hidden');
    if (showPrev) { cPrev.setAttribute('cx', x(d)); cPrev.setAttribute('cy', y(P.prevCum[d - 1])); }
    showTip(rows(d), cx, cy);
  };
  const leave = () => { cross.setAttribute('visibility', 'hidden'); hideTip(); };
  const dayAt = (clientX) => {
    const r = root.getBoundingClientRect();
    return clamp(Math.round(((((clientX - r.left) * W) / r.width) - m.l) / pw * (span - 1)) + 1, 1, span);
  };
  root.addEventListener('pointermove', (e) => focusDay(dayAt(e.clientX), e.clientX, e.clientY));
  root.addEventListener('pointerleave', leave);
  let kb = P.elapsed;
  const kbShow = () => {
    const r = root.getBoundingClientRect();
    const v = P.cum[kb - 1] ?? P.prevCum[kb - 1] ?? 0;
    focusDay(kb, r.left + (x(kb) / W) * r.width, r.top + (y(v) / H) * r.height);
  };
  root.addEventListener('focus', () => { kb = clamp(kb, 1, span); kbShow(); });
  root.addEventListener('blur', leave);
  root.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step) kb = clamp(kb + step, 1, span);
    else if (e.key === 'Home') kb = 1;
    else if (e.key === 'End') kb = span;
    else if (e.key === 'Escape') return leave();
    else return;
    e.preventDefault();
    kbShow();
  });
  host.replaceChildren(root);
}

export function paceTable(s) {
  const P = paceModel(s);
  const body = [];
  for (let d = 1; d <= Math.max(P.days, P.prevCum.length); d++) {
    body.push(el('tr', {},
      el('th', { scope: 'row' }, String(d)),
      el('td', { class: 'num' }, d <= P.elapsed ? eur(P.cum[d - 1] ?? 0) : '–'),
      el('td', { class: 'num' }, d <= P.prevCum.length ? eur(P.prevCum[d - 1]) : '–')));
  }
  return el('table', { class: 'viz-table' },
    el('caption', { class: 'sr' }, `Spesa accumulata: ${P.name} e ${P.prevName}`),
    el('thead', {}, el('tr', {}, el('th', {}, 'Giorno'), el('th', { class: 'num' }, P.name), el('th', { class: 'num' }, P.prevName))),
    el('tbody', {}, body));
}

// ───────────────────────── Ultimi 12 mesi ─────────────────────────
export const avgExpense = (months, asOf) => {
  const done = months.filter((x) => x.month < asOf.slice(0, 7) && x.expense > 0);
  return done.length ? Math.round(done.reduce((a, x) => a + x.expense, 0) / done.length) : 0;
};

function barPath(x, base, w, h, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  const t = base - h;
  return `M${x} ${base}V${t + rr}Q${x} ${t} ${x + rr} ${t}H${x + w - rr}Q${x + w} ${t} ${x + w} ${t + rr}V${base}Z`;
}

export function monthsChart(host, s, onSelect) {
  const W = Math.max(Math.round(host.clientWidth), 280);
  const H = W < 520 ? 244 : 296;
  const m = { l: 42, r: 4, t: 12, b: 40 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const n = s.months.length;
  const slot = pw / n;
  const bw = clamp(Math.floor((slot - 10) / 2), 4, 22);
  const gap = 2;
  const sc = niceScale(Math.max(...s.months.flatMap((x) => [x.income, x.expense]), 100) * 1.02);
  const compact = sc.max / 100 >= 10000;
  const y = (v) => m.t + ph - (v / sc.max) * ph;
  const base = m.t + ph;
  const nowMonth = s.asOf.slice(0, 7);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'months', role: 'group', 'aria-label': 'Entrate e uscite degli ultimi 12 mesi. Scegli un mese per aprirlo.' });
  sc.ticks.forEach((t, i) => {
    root.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: i ? 'grid' : 'axis' }));
    root.append(svg('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'tick' }, axisLabel(t, compact)));
  });

  s.months.forEach((mo, i) => {
    const cx = m.l + slot * i + slot / 2;
    const sel = mo.month === s.month;
    const g = svg('g', { class: `slot${sel ? ' sel' : ''}`, tabindex: 0, role: 'button', 'aria-pressed': sel, 'aria-label': `${monthLabel(mo.month)}: entrate ${eur(mo.income)}, uscite ${eur(mo.expense)}` });
    g.append(svg('rect', { x: cx - slot / 2 + 1, y: m.t - 4, width: slot - 2, height: ph + 8 + 34, rx: 8, class: 'band' }));
    g.append(svg('path', { d: barPath(cx - bw - gap / 2, base, bw, (mo.income / sc.max) * ph), class: 'bar in' }));
    g.append(svg('path', { d: barPath(cx + gap / 2, base, bw, (mo.expense / sc.max) * ph), class: 'bar out' }));
    // su schermi stretti le etichette dei mesi si alternano, partendo dal mese più recente
    const showLabel = slot >= 34 || (n - 1 - i) % 2 === 0;
    if (showLabel) g.append(svg('text', { x: cx, y: H - (mo.month.endsWith('-01') || i === 0 ? 20 : 12), 'text-anchor': 'middle', class: 'tick mlabel' }, shortMonth(mo.month)));
    if (showLabel && (mo.month.endsWith('-01') || i === 0)) g.append(svg('text', { x: cx, y: H - 6, 'text-anchor': 'middle', class: 'tick year' }, mo.month.slice(0, 4)));
    g.append(svg('rect', { x: cx - slot / 2, y: 0, width: slot, height: H, fill: 'transparent', class: 'hit' }));
    const content = () => ({
      title: monthLabel(mo.month) + (mo.month === nowMonth ? ' (in corso)' : ''),
      rows: [
        { key: 'bar', tone: 'in', label: 'Entrate', value: eur(mo.income) },
        { key: 'bar', tone: 'out', label: 'Uscite', value: eur(mo.expense) },
      ],
      note: mo.income || mo.expense ? `Saldo ${signed(mo.income - mo.expense)}` : 'Nessuna operazione',
    });
    g.addEventListener('pointermove', (e) => showTip(content(), e.clientX, e.clientY));
    g.addEventListener('pointerleave', hideTip);
    g.addEventListener('focus', () => tipAtElement(g.querySelector('.bar.out') || g.querySelector('.hit'), content()));
    g.addEventListener('blur', hideTip);
    g.addEventListener('click', () => { hideTip(); onSelect(mo.month); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hideTip(); onSelect(mo.month); } });
    root.append(g);
  });

  const avg = avgExpense(s.months, s.asOf);
  if (avg > 0) root.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(avg), y2: y(avg), class: 'avg' }));
  host.replaceChildren(root);
}

export function monthsTable(s) {
  return el('table', { class: 'viz-table' },
    el('caption', { class: 'sr' }, 'Entrate e uscite degli ultimi 12 mesi'),
    el('thead', {}, el('tr', {}, el('th', {}, 'Mese'), el('th', { class: 'num' }, 'Entrate'), el('th', { class: 'num' }, 'Uscite'), el('th', { class: 'num' }, 'Saldo'))),
    el('tbody', {}, s.months.map((x) => el('tr', {},
      el('th', { scope: 'row' }, monthLabel(x.month)),
      el('td', { class: 'num' }, eur(x.income)),
      el('td', { class: 'num' }, eur(x.expense)),
      el('td', { class: 'num' }, signed(x.income - x.expense))))));
}

// ───────────────────────── Calendario della spesa ─────────────────────────
// Un livello da 0 a 5 per giorno (scala sulla radice: i giorni piccoli restano leggibili).
export const heatLevel = (out, max) => {
  if (!out) return 0;
  const t = Math.sqrt(out / max);
  return t < 0.25 ? 1 : t < 0.45 ? 2 : t < 0.65 ? 3 : t < 0.85 ? 4 : 5;
};
export const priciestDay = (s) => s.daily.reduce((b, d) => (d.out > (b?.out ?? 0) ? d : b), null);

export function calendar(host, s, selectedDay, onPick) {
  const max = Math.max(...s.daily.map((d) => d.out), 0);
  const today = s.current ? Number(s.asOf.slice(8)) : null;
  const first = new Date(Date.UTC(+s.month.slice(0, 4), +s.month.slice(5) - 1, 1)).getUTCDay();
  const grid = el('div', { class: 'cal', role: 'group', 'aria-label': `Spesa giorno per giorno, ${monthLabel(s.month)}` });
  ['L', 'M', 'M', 'G', 'V', 'S', 'D'].forEach((w, i) => grid.append(el('span', { class: 'wd', 'aria-hidden': 'true' }, w)));
  for (let i = 0; i < (first + 6) % 7; i++) grid.append(el('span', { class: 'blank', 'aria-hidden': 'true' }));
  for (const d of s.daily) {
    const future = today != null && d.day > today;
    const sel = selectedDay === d.day;
    const label = `${dayLabel(s.month, d.day)}: ${d.n ? `${d.out ? `spesi ${eur(d.out)}` : 'nessuna spesa'}${d.in ? `, entrate ${eur(d.in)}` : ''}, ${plural(d.n, 'operazione', 'operazioni')}` : 'nessuna operazione'}`;
    const b = el('button', { type: 'button', class: `cell h${heatLevel(d.out, max)}${d.day === today ? ' today' : ''}`, 'aria-pressed': sel, 'aria-label': label, disabled: future }, el('span', { class: 'd' }, String(d.day)), d.in ? el('i', { class: 'dot-in', 'aria-hidden': 'true' }) : null);
    const content = () => ({
      title: dayLabel(s.month, d.day),
      rows: [d.out ? { key: 'bar', tone: 'out', label: 'Spesa', value: eur(d.out) } : null, d.in ? { key: 'bar', tone: 'in', label: 'Entrate', value: eur(d.in) } : null].filter(Boolean),
      note: d.n ? plural(d.n, 'operazione', 'operazioni') : 'Nessuna operazione',
    });
    if (!future) {
      b.addEventListener('pointermove', (e) => showTip(content(), e.clientX, e.clientY));
      b.addEventListener('pointerleave', hideTip);
      b.addEventListener('focus', () => tipAtElement(b, content()));
      b.addEventListener('blur', hideTip);
      b.addEventListener('click', () => { hideTip(); onPick(sel ? null : d.day); });
    }
    grid.append(b);
  }
  host.replaceChildren(grid);
}

export function calendarTable(s) {
  const rows = s.daily.filter((d) => d.n > 0);
  return el('table', { class: 'viz-table' },
    el('caption', { class: 'sr' }, `Operazioni giorno per giorno, ${monthLabel(s.month)}`),
    el('thead', {}, el('tr', {}, el('th', {}, 'Giorno'), el('th', { class: 'num' }, 'Spesa'), el('th', { class: 'num' }, 'Entrate'), el('th', { class: 'num' }, 'Operazioni'))),
    el('tbody', {}, rows.length ? rows.map((d) => el('tr', {},
      el('th', { scope: 'row' }, dayLabel(s.month, d.day)),
      el('td', { class: 'num' }, eur(d.out)),
      el('td', { class: 'num' }, eur(d.in)),
      el('td', { class: 'num' }, String(d.n)))) : [el('tr', {}, el('td', { colspan: 4 }, 'Nessuna operazione in questo mese.'))]));
}

// ───────────────────────── Sparkline (6 colonne) ─────────────────────────
// `tone`: 'in' | 'out'. Il periodo scelto è l'ultimo e porta il colore; gli altri restano grigi.
export function spark(values, tone, label) {
  const w = 64, h = 24, bw = 8, gap = 4;
  const max = Math.max(...values, 1);
  const root = svg('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h, class: 'spark', role: 'img', 'aria-label': label });
  values.forEach((v, i) => {
    const bh = v > 0 ? Math.max(3, (v / max) * h) : 0;
    const last = i === values.length - 1;
    if (bh) root.append(svg('path', { d: barPath(i * (bw + gap), h, bw, bh, 2), class: `sb ${last ? tone : 'rest'}` }));
    else root.append(svg('rect', { x: i * (bw + gap), y: h - 1, width: bw, height: 1, class: 'sb rest' }));
  });
  return root;
}
