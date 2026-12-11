// Client minimale dell'API Bot di Telegram (nessuna dipendenza).
let token = null;

export const initTelegram = (t) => { token = t; };
export const telegramEnabled = () => !!token;

export async function tg(method, body = {}, timeoutMs = 65_000) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return r.json();
}

// true = inviato · false = rifiutato da Telegram (es. bot bloccato: inutile riprovare)
// lancia un errore se la rete è giù o Telegram è in difficoltà (conviene riprovare)
// buttons: righe di bottoni [[{ text, data }]] sotto al messaggio (inline keyboard)
export const keyboard = (buttons) =>
  buttons?.length ? { reply_markup: { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } } : {};

export async function sendMessage(chatId, text, buttons) {
  const res = await tg('sendMessage', { chat_id: chatId, text: String(text).slice(0, 4000), ...keyboard(buttons) }, 15_000);
  if (res.ok) return true;
  if (res.error_code === 429 || res.error_code >= 500) throw new Error(res.description || 'Telegram non disponibile');
  console.error(`[bot] sendMessage rifiutato (${res.error_code}): ${res.description}`);
  return false;
}
