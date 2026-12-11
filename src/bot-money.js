// Comandi del bot per Pocket, Risparmi e investimenti, più gli avvisi sui budget.
//   pocket · pocket vacanza +100 · pocket vacanza -50 hotel · pocket vacanza -50 rientro
//   risparmi · risparmi emergenza +200 contodeposito · risparmi emergenza -150 rientro
//   sposta 100 pocket vacanza → risparmi emergenza · sposta 50 vacanza → disponibile
//   compra vwce 2 340 · vendi vwce 1 175 · valore vwce 2350 · saldo
import { db, thisMonth } from './db.js';
import { formatEuro, parseAmountToCents } from './parser.js';
import {
  addHolding, buy, createPot, deposit, findHolding, findPot, pots, sell, spendFrom, transfer, updateHolding, wealth, withdrawBack,
} from './money.js';
import { PriceError, quote, searchSymbol } from './prices.js';

const AMT = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
const num = (s) => Number(String(s).replace(',', '.'));
const GIA = /(^|\s)(gi[aà]|avevo)(?=\s|$)/iu;  // "risparmi emergenza +200 già" = soldi che avevi già da parte
const BACK = /^(rientro|rientra|indietro|torna|disponibile|saldo)$/i;
const LABEL = { pocket: 'pocket', saving: 'risparmi' };

function potLine(p) {
  const goal = p.goal ? ` di ${formatEuro(p.goal)} (${Math.min(100, Math.round((p.balance / p.goal) * 100))}%)` : '';
  const val = p.value !== p.balance ? `, valore ${formatEuro(p.value)}` : '';
  return `• ${p.name}: ${formatEuro(p.balance)}${goal}${val}`;
}

const crossedText = (pot, crossed) => {
  if (!crossed?.length) return '';
  if (crossed.includes(100)) return `\n🏆 Obiettivo "${pot.name}" raggiunto! LIVELLO MAX`;
  return `\n⭐ "${pot.name}" ha superato il ${crossed.at(-1)}%: sei al livello ${crossed.at(-1) / 25}!`;
};

function listText(userId, kind) {
  const list = pots(userId, kind);
  if (!list.length) return kind === 'pocket' ? 'Nessun pocket. Creane uno scrivendo: pocket vacanza +100' : 'Nessun risparmio.';
  const tot = list.reduce((a, p) => a + p.value, 0);
  return `${kind === 'pocket' ? '👛 Pocket' : '🏦 Risparmi'}: ${formatEuro(tot)}\n${list.map(potLine).join('\n')}`;
}

/** "pocket vacanza +100 nota" / "risparmi emergenza -50 rientro" */
function potCommand(userId, kind, rest) {
  if (!rest) return listText(userId, kind);
  const m = rest.match(new RegExp(`^(.+?)\\s+([+-−])\\s*${AMT}\\s*(?:€|euro)?(?:\\s+(.*))?$`, 'iu'));
  if (!m) {
    const p = findPot(userId, kind, rest);
    return p ? listText(userId, kind) : `Non ho capito. Esempi:\n${kind} vacanza +100\n${kind} vacanza -50 hotel (spesa)\n${kind} vacanza -50 rientro (torna al disponibile)`;
  }
  const [, name, sign, amount, extraRaw = ''] = m;
  const existing = sign === '+' && GIA.test(extraRaw);
  const extra = existing ? extraRaw.replace(GIA, ' ').replace(/\s+/g, ' ').trim() : extraRaw;
  const cents = parseAmountToCents(amount);
  if (!cents) return 'Importo non valido.';
  let pot = findPot(userId, kind, name);
  if (sign === '+') {
    if (!pot) {
      if (kind === 'saving') return `Non trovo "${name}" nei risparmi. Sezioni: ${pots(userId, 'saving').map((p) => p.name).join(', ')}. Ne crei altre dalla dashboard.`;
      pot = createPot(userId, { kind, name });
    }
    const r = deposit(userId, pot.id, cents, { holding: kind === 'saving' && extra ? extra : null, note: kind === 'pocket' ? extra : '', existing });
    return `✅ +${formatEuro(cents)} in ${LABEL[kind]} "${pot.name}"${extra && kind === 'saving' ? ` (${extra})` : ''}${existing ? ', soldi che avevi già da parte' : ''}. Ora ci sono ${formatEuro(r.balance)}${pot.goal_cents ? ` di ${formatEuro(pot.goal_cents)}` : ''}.${crossedText(pot, r.crossed)}\nDisponibile: ${formatEuro(wealth(userId).available)}${existing ? ' (non cambia)' : ''}`;
  }
  if (!pot) return `Non trovo "${name}" tra i ${LABEL[kind]}.`;
  if (!extra || BACK.test(extra.trim())) {
    const r = withdrawBack(userId, pot.id, cents);
    return `↩️ ${formatEuro(cents)} da "${pot.name}" tornano nel disponibile. In "${pot.name}" restano ${formatEuro(r.balance)}.`;
  }
  const tag = extra.match(/(^|\s)#([\p{L}\p{N}_-]+)/u)?.[2] ?? null;
  const place = extra.replace(/(^|\s)#[\p{L}\p{N}_-]+/u, '').trim();
  const r = spendFrom(userId, pot.id, cents, place, { source: 'bot', tag });
  return `🧾 Spesa di ${formatEuro(cents)} · ${place} → ${r.tx.category}, pagata con "${pot.name}". Restano ${formatEuro(r.balance)}.`;
}

function side(userId, text) {
  const t = text.trim().toLowerCase();
  if (/^(disponibile|saldo|conto)$/.test(t)) return { pot: null, label: 'disponibile' };
  const m = t.match(/^(pocket|risparmi?)\s+(.+)$/);
  const kinds = m ? [m[1] === 'pocket' ? 'pocket' : 'saving'] : ['pocket', 'saving'];
  const name = m ? m[2] : t;
  for (const k of kinds) { const p = findPot(userId, k, name); if (p) return { pot: p, label: `${LABEL[k]} "${p.name}"` }; }
  return null;
}

function moveCommand(userId, rest) {
  const m = rest.match(new RegExp(`^${AMT}\\s*(?:€|euro)?\\s+(?:da\\s+)?(.+?)\\s*(?:→|->|>|\\s(?:a|in|verso|nel|nei|al)\\s)\\s*(.+)$`, 'iu'));
  if (!m) return 'Esempio: sposta 100 pocket vacanza → risparmi emergenza\n(oppure: sposta 50 vacanza → disponibile)';
  const cents = parseAmountToCents(m[1]);
  const from = side(userId, m[2]);
  const to = side(userId, m[3]);
  if (!cents) return 'Importo non valido.';
  if (!from) return `Non trovo "${m[2]}".`;
  if (!to) return `Non trovo "${m[3]}".`;
  transfer(userId, from.pot?.id ?? null, to.pot?.id ?? null, cents);
  return `🔀 Spostati ${formatEuro(cents)}: ${from.label} → ${to.label}. Non è né un'entrata né una spesa.`;
}

const investPot = (userId) => pots(userId, 'saving').find((p) => p.role === 'invest');

async function tradeCommand(userId, kind, rest) {
  const existing = kind === 'buy' && /\s(gi[aà]|avevo)$/iu.test(rest);  // "compra vwce 10 900 già"
  if (existing) rest = rest.replace(/\s+(gi[aà]|avevo)$/iu, '');
  const m = rest.match(new RegExp(`^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s+${AMT}\\s*(?:€|euro)?$`, 'iu'));
  if (!m) return kind === 'buy' ? 'Esempio: compra vwce 2 340 (2 quote per 340 € in tutto)' : 'Esempio: vendi vwce 1 175 (1 quota, incassati 175 €)';
  const [, name, unitsRaw, amount] = m;
  const inv = investPot(userId);
  const cents = parseAmountToCents(amount);
  if (!cents) return 'Importo non valido.';
  let h = findHolding(userId, inv.id, name);
  let found = '';
  if (!h) {
    if (kind === 'sell') return `Non hai "${name}" negli investimenti.`;
    let sym = null;
    try { sym = await searchSymbol(name); } catch { /* Yahoo non risponde: resta senza ticker */ }
    h = addHolding(userId, inv.id, { name: sym?.name ? `${name.toUpperCase()}` : name, ticker: sym?.symbol ?? null });
    found = sym ? `\nNuova posizione: ${sym.symbol} (${sym.name}).` : '\nNuova posizione senza ticker: il valore lo aggiorni con "valore …".';
    if (sym) { try { const q = await quote(sym.symbol); db.prepare('UPDATE holdings SET price_cents = ?, price_at = ? WHERE id = ?').run(q.cents, Date.now(), h.id); } catch { /* al prossimo aggiornamento */ } }
  }
  if (kind === 'buy') buy(userId, inv.id, h.id, num(unitsRaw), cents, undefined, { existing });
  else sell(userId, inv.id, h.id, num(unitsRaw), cents);
  const cur = db.prepare('SELECT units FROM holdings WHERE id = ?').get(h.id).units;
  return kind === 'buy'
    ? `📈 ${existing ? 'Registrate' : 'Comprate'} ${unitsRaw} quote di ${h.ticker || h.name} ${existing ? `che avevi già (pagate ${formatEuro(cents)}, il disponibile non cambia)` : `per ${formatEuro(cents)}`}. Ora ne hai ${String(+cur.toFixed(6)).replace('.', ',')}.${found}`
    : `📉 Vendute ${unitsRaw} quote di ${h.ticker || h.name}: ${formatEuro(cents)} tornano nel disponibile. Ne restano ${String(+cur.toFixed(6)).replace('.', ',')}.`;
}

function valueCommand(userId, rest) {
  const m = rest.match(new RegExp(`^(.+?)\\s+${AMT}\\s*(?:€|euro)?$`, 'iu'));
  if (!m) return 'Esempio: valore vwce 2350 (valore totale della posizione, in euro)';
  const inv = pots(userId, 'saving');
  for (const p of inv) {
    const h = findHolding(userId, p.id, m[1]);
    if (h) {
      updateHolding(userId, h.id, { manualCents: parseAmountToCents(m[2]) });
      return `✍️ Valore di ${h.ticker || h.name} aggiornato a ${formatEuro(parseAmountToCents(m[2]))}. Vale finché non arriva un prezzo nuovo da Yahoo.`;
    }
  }
  return `Non trovo "${m[1]}" tra le posizioni dei risparmi.`;
}

export function saldoText(userId) {
  const w = wealth(userId);
  const t = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN type = 'in' THEN amount_cents END), 0) AS i, COALESCE(SUM(CASE WHEN type = 'out' THEN amount_cents END), 0) AS o
     FROM transactions WHERE user_id = ? AND substr(date, 1, 7) = ?`
  ).get(userId, thisMonth());
  return `💶 Disponibile: ${formatEuro(w.available)}\nPocket: ${formatEuro(w.pocket)} · Risparmi: ${formatEuro(w.savings)}\nPatrimonio: ${formatEuro(w.total)}\n\nQuesto mese\nEntrate: ${formatEuro(t.i)}\nUscite: ${formatEuro(t.o)}`;
}

/** Comandi di soldi in testo libero o con la barra. → risposta, oppure null se non è un comando di soldi. */
export async function handleMoney(userId, msg) {
  const m = msg.trim().match(/^\/?(pocket|risparmi|risparmio|sposta|compra|vendi|valore|saldo|disponibile)(?:@\w+)?\b\s*(.*)$/is);
  if (!m) return null;
  const cmd = m[1].toLowerCase();
  const rest = m[2].trim();
  try {
    if (cmd === 'pocket') return potCommand(userId, 'pocket', rest);
    if (cmd.startsWith('risparmi')) return potCommand(userId, 'saving', rest);
    if (cmd === 'sposta') return moveCommand(userId, rest);
    if (cmd === 'compra') return await tradeCommand(userId, 'buy', rest);
    if (cmd === 'vendi') return await tradeCommand(userId, 'sell', rest);
    if (cmd === 'valore') return valueCommand(userId, rest);
    if (!rest) return saldoText(userId);
    return null;
  } catch (e) {
    if (e.status || e instanceof PriceError) return `⚠️ ${e.message}`;
    throw e;
  }
}

/** Avviso quando una spesa porta la categoria oltre l'80% o il 100% del budget del mese. */
export function budgetNote(userId, category, cents, date) {
  const c = db.prepare("SELECT budget_cents FROM categories WHERE user_id = ? AND type = 'out' AND name = ?").get(userId, category);
  if (!c?.budget_cents) return '';
  const total = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS t FROM transactions WHERE user_id = ? AND type = 'out' AND category = ? AND substr(date, 1, 7) = ?")
    .get(userId, category, date.slice(0, 7)).t;
  const before = total - cents;
  const b = c.budget_cents;
  if (before < b && total >= b) return `\n🔴 Budget di ${category} superato: ${formatEuro(total)} su ${formatEuro(b)}.`;
  if (before < b * 0.8 && total >= b * 0.8) return `\n🟡 ${category} all'${Math.round((total / b) * 100)}% del budget: ${formatEuro(total)} su ${formatEuro(b)}.`;
  return '';
}
