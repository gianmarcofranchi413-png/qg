// Utility condivise: DOM, formattazione in italiano, tooltip dei grafici.

export const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((k) => k != null && k !== false));
  return e;
}

export function svg(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

export const eur = (cents) => (cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
export const eurRound = (cents) =>
  (cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: 'always' });
const MINUS = '−';
export const signed = (cents) => (cents < 0 ? MINUS : cents > 0 ? '+' : '') + eur(Math.abs(cents));

export const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const monthName = (m) => MESI[+m.slice(5) - 1];
export const monthLabel = (m) => {
  const n = monthName(m);
  return `${n[0].toUpperCase()}${n.slice(1)} ${m.slice(0, 4)}`;
};
export const shortMonth = (m) => monthName(m).slice(0, 3);
export const dayLabel = (month, day) => `${day} ${monthName(month)}`;
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Asse dei valori: estremi "puliti" (1, 2, 2.5, 5 × 10^n) in euro, restituiti in centesimi.
export function niceScale(maxCents, steps = 4) {
  const max = Math.max(maxCents / 100, 1);
  const raw = max / steps;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow;
  const count = Math.ceil(max / step);
  return { step: step * 100, max: step * count * 100, ticks: Array.from({ length: count + 1 }, (_, i) => i * step * 100) };
}
// In pieno sotto 10.000, in forma compatta oltre: un solo stile per asse.
export const axisLabel = (cents, compact) => {
  const e = cents / 100;
  if (!compact) return e.toLocaleString('it-IT', { maximumFractionDigits: 1, useGrouping: 'always' });
  return `${(e / 1000).toLocaleString('it-IT', { maximumFractionDigits: 1 })}k`;
};

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---- Tooltip: uno solo per pagina, riempito con textContent (mai innerHTML) ----
let tipEl;
function tip() {
  if (!tipEl) {
    tipEl = el('div', { class: 'tip', role: 'tooltip', id: 'tip', hidden: true });
    document.body.append(tipEl);
  }
  return tipEl;
}
/**
 * rows: [{ key: 'line' | 'bar' | 'dash' | null, tone: 'in' | 'out' | 'ghost', label, value }]
 * Il valore guida, l'etichetta segue.
 */
export function showTip({ title, rows = [], note }, x, y) {
  const t = tip();
  t.replaceChildren(...[
    title ? el('div', { class: 'tip-title' }, title) : null,
    ...rows.map((r) =>
      el('div', { class: 'tip-row' },
        r.key ? el('i', { class: `tip-key ${r.key} ${r.tone || ''}` }) : el('i', { class: 'tip-key none' }),
        el('b', { class: 'tip-val' }, r.value),
        el('span', { class: 'tip-lab' }, r.label))),
    note ? el('div', { class: 'tip-note' }, note) : null,
  ].filter(Boolean));
  t.hidden = false;
  const pad = 12;
  const { width: w, height: h } = t.getBoundingClientRect();
  let left = x + 14;
  if (left + w > innerWidth - pad) left = x - w - 14;
  let top = y - h - 14;
  if (top < pad) top = y + 18;
  t.style.left = `${Math.max(pad, left)}px`;
  t.style.top = `${Math.max(pad, Math.min(top, innerHeight - h - pad))}px`;
}
export const hideTip = () => { if (tipEl) tipEl.hidden = true; };
// Per chi naviga da tastiera: posiziona il tooltip sull'elemento che ha il focus.
export function tipAtElement(node, content) {
  const r = node.getBoundingClientRect();
  showTip(content, r.left + r.width / 2, r.top);
}
