// Interpreta i messaggi liberi del bot: "12,50 caffè", "-30 benzina", "+1500 stipendio",
// "entrata 200 rimborso", "pizza 8 #cene". Il testo accanto all'importo è il luogo
// (per le entrate, la fonte).

const MARKERS_IN = new Set(['entrata', 'incasso', 'guadagno']);
const MARKERS_OUT = new Set(['uscita', 'pagato', 'speso']);
const INCOME_WORDS = new Set(['stipendio', 'rimborso', 'bonus', 'entrata', 'incasso', 'guadagno', 'paga']);

const AMOUNT = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
const CURRENCY = '(?:€|euro\\b|eur\\b)?';

export function parseAmountToCents(raw) {
  let s = String(raw).trim();
  if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const cents = Math.round(n * 100);
  return cents > 0 && cents <= 100_000_000_00 ? cents : null;
}

export function parseTransaction(input) {
  let s = String(input ?? '').trim();
  if (!s) return null;

  let type = null;
  let marker = '';
  let m = s.match(/^([+-])\s*/);
  if (m) {
    type = m[1] === '+' ? 'in' : 'out';
    s = s.slice(m[0].length);
  } else if ((m = s.match(/^(\p{L}+)\s+(?=[\d€])/u))) {
    const w = m[1].toLowerCase();
    if (MARKERS_IN.has(w)) type = 'in';
    else if (MARKERS_OUT.has(w)) type = 'out';
    if (type) { marker = w; s = s.slice(m[0].length); }
  }

  // categoria esplicita con #tag
  let tag = null;
  s = s.replace(/(^|\s)#([\p{L}\p{N}_-]+)/u, (_, sp, t) => { tag = t; return sp; }).trim();

  let cents = null;
  let rest = '';
  let am = s.match(new RegExp(`^€?\\s*${AMOUNT}\\s*${CURRENCY}(?:\\s+(.*))?$`, 'iu'));
  if (am) {
    cents = parseAmountToCents(am[1]);
    rest = am[2] ?? '';
  } else if ((am = s.match(new RegExp(`^(.*?)\\s+€?\\s*${AMOUNT}\\s*${CURRENCY}$`, 'iu')))) {
    cents = parseAmountToCents(am[2]);
    rest = am[1];
  } else if ((am = s.match(new RegExp(`^(\\p{L}+)\\s+€?\\s*${AMOUNT}\\s*${CURRENCY}(?:\\s+(.*))?$`, 'iu')))) {
    // "spesa 45 esselunga": parola, importo, resto
    cents = parseAmountToCents(am[2]);
    rest = `${am[1]} ${am[3] ?? ''}`;
  }
  if (!cents) return null;

  rest = rest.replace(/\s+/g, ' ').trim();
  if (!type) {
    const words = rest.toLowerCase().split(/[^\p{L}]+/u);
    type = words.some((w) => INCOME_WORDS.has(w)) ? 'in' : 'out';
  }
  const description = rest || marker || '';
  // la categoria la decide il luogo (src/categories.js); "#tag" la impone
  return { type, cents, description: description.slice(0, 200), tag };
}

export function formatEuro(cents) {
  return (cents / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
}
