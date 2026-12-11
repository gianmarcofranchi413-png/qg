// Impostazioni: categorie e luoghi, Telegram, calendario, messaggi automatici, export.
import { $, el, eur } from './lib.js';

async function loadSaldo() {
  const w = await call('GET', '/api/wealth');
  $('saldo-now').replaceChildren('Adesso: ', el('b', {}, eur(w.available)), ` disponibili, ${eur(w.pocket)} nei pocket, ${eur(w.savings)} nei risparmi.`);
  sf.eveningOn.checked = w.eveningOn;
}
$('saldo-form').onsubmit = (e) => {
  e.preventDefault();
  act(async () => { await call('PUT', '/api/profile', { available: e.target.available.value }); e.target.reset(); toast('Saldo disponibile aggiornato'); await loadSaldo(); });
};
import { call, mountShell, toast } from './shell.js';

const act = async (fn) => { try { await fn(); } catch (e) { toast(e.message); } };
const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
let view = null;

// ───────── Categorie e luoghi ─────────
function moveSelect(p, cats, current) {
  const sel = el('select', { 'aria-label': `Sposta "${p.name}" in un'altra categoria`, title: 'Sposta in un\'altra categoria' },
    current == null ? el('option', { value: '' }, 'Scegli la categoria…') : null,
    ...cats.map((c) => el('option', { value: c.id, selected: c.id === current }, c.name)));
  sel.onchange = () => act(async () => {
    if (!sel.value) return;
    await call('PATCH', `/api/places/${p.id}`, { categoryId: Number(sel.value) });
    toast(`"${cap(p.name)}" spostato in ${cats.find((c) => c.id === Number(sel.value)).name}${p.n ? `, con ${p.n === 1 ? "la sua operazione" : `le sue ${p.n} operazioni`}` : ''}`);
    await load();
  });
  return sel;
}

function placeChip(p, cats, current) {
  const del = el('button', { type: 'button', 'aria-label': `Togli "${p.name}"`, title: 'Togli' }, '×');
  del.onclick = () => act(async () => {
    if (p.n && !confirm(`Togliere "${p.name}"? Le ${p.n} operazioni già registrate restano nella loro categoria; la prossima volta il bot ti chiederà di nuovo dove metterlo.`)) return;
    await call('DELETE', `/api/places/${p.id}`);
    await load();
  });
  return el('span', { class: 'pl' }, cap(p.name), p.n ? el('small', {}, `×${p.n}`) : null, moveSelect(p, cats, current), del);
}

function addPlaceForm(cat) {
  const input = el('input', { name: 'name', placeholder: '+ luogo', maxlength: 120, 'aria-label': `Aggiungi un luogo a ${cat.name}`, autocomplete: 'off' });
  const f = el('form', {}, input);
  f.onsubmit = (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    act(async () => { await call('POST', '/api/places', { categoryId: cat.id, name: input.value }); await load(); $(`cat-${cat.id}`)?.querySelector('input')?.focus(); });
  };
  return f;
}

function catBlock(cat, cats) {
  const edit = el('button', { class: 'linkbtn', type: 'button' }, 'Modifica');
  edit.onclick = () => openCat(cat);
  return el('div', { class: 'catblock', id: `cat-${cat.id}` },
    el('div', { class: 'cat-hd' },
      el('h3', {}, cat.name),
      cat.type === 'out' ? el('span', { class: 'bud' }, cat.budget ? `budget ${eur(cat.budget)} al mese` : 'nessun budget') : null,
      edit),
    el('div', { class: 'kw' },
      ...cat.places.map((p) => placeChip(p, cats, cat.id)),
      addPlaceForm(cat)),
    cat.fallback ? el('p', { class: 'muted hint mt' }, 'Qui finiscono le operazioni senza un luogo riconosciuto.') : null);
}

function render() {
  const un = view.unassigned.filter((p) => p.type === 'out' || p.type === 'in');
  const box = $('luoghi');
  box.hidden = !un.length;
  box.replaceChildren(
    el('h3', {}, un.length === 1 ? '1 luogo nuovo da assegnare' : `${un.length} luoghi nuovi da assegnare`),
    el('p', { class: 'muted hint' }, 'Finché non scegli, le loro operazioni stanno in Altro.'),
    el('div', { class: 'kw' }, ...un.map((p) => placeChip(p, view[p.type], null))));
  $('cats-out').replaceChildren(...view.out.map((c) => catBlock(c, view.out)));
  $('cats-in').replaceChildren(...view.in.map((c) => catBlock(c, view.in)));
}

async function load() {
  view = await call('GET', '/api/categories');
  render();
}

// finestra "Nuova categoria" / "Modifica"
const dlg = $('cat-dialog');
const cf = $('cat-form');
let editing = null;   // { cat } oppure { type } per una nuova
const catError = (t) => { $('cat-error').textContent = t ?? ''; $('cat-error').hidden = !t; };
function openCat(cat, type) {
  editing = cat ? { cat } : { type };
  catError();
  $('cat-heading').textContent = cat ? `Modifica "${cat.name}"` : type === 'in' ? 'Nuova categoria di entrate' : 'Nuova categoria di uscite';
  cf.name.value = cat?.name ?? '';
  cf.budget.value = cat?.budget ? String(cat.budget / 100).replace('.', ',') : '';
  $('budget-wrap').hidden = (cat?.type ?? type) !== 'out';
  $('cat-delete').hidden = !cat || cat.fallback;
  dlg.showModal();
}
$('cat-new-out').onclick = () => openCat(null, 'out');
$('cat-new-in').onclick = () => openCat(null, 'in');
$('cat-cancel').onclick = () => dlg.close();
$('cat-delete').onclick = async () => {
  const c = editing.cat;
  if (!confirm(`Eliminare "${c.name}"? Le sue operazioni vanno in ${c.type === 'in' ? 'Altre entrate' : 'Altro'} e i suoi luoghi tornano da assegnare.`)) return;
  try { await call('DELETE', `/api/categories/${c.id}`); dlg.close(); await load(); } catch (e) { catError(e.message); }
};
cf.onsubmit = async (e) => {
  e.preventDefault();
  catError();
  try {
    let id = editing.cat?.id;
    if (!id) id = (await call('POST', '/api/categories', { type: editing.type, name: cf.name.value })).id;
    const body = {};
    if (editing.cat && cf.name.value.trim() !== editing.cat.name) body.name = cf.name.value;
    if ((editing.cat?.type ?? editing.type) === 'out') body.budget = cf.budget.value.trim() || null;
    if (Object.keys(body).length) await call('PATCH', `/api/categories/${id}`, body);
    dlg.close();
    await load();
    $(`cat-${id}`)?.scrollIntoView({ block: 'center' });
  } catch (err) { catError(err.message); }
};

// ───────── Telegram ─────────
let me = null;
async function paintTelegram() {
  me = await call('GET', '/api/me');
  const body = $('tg-body');
  body.replaceChildren();
  if (!me.botEnabled) { body.append(el('p', { class: 'sub' }, 'Il bot non è attivo: imposta TELEGRAM_BOT_TOKEN nel file .env e riavvia il server.')); return; }
  if (me.telegramLinked) {
    const b = el('button', { class: 'btn', type: 'button' }, 'Scollega Telegram');
    b.onclick = () => act(async () => { if (!confirm('Scollegare Telegram? Il bot smetterà di registrare le tue operazioni.')) return; await call('DELETE', '/api/telegram/link'); await paintTelegram(); });
    body.append(el('p', { class: 'sub' }, '✅ Telegram è collegato. Scrivi al bot, ad esempio: 12 bar'), el('p', { class: 'mt' }, b));
    return;
  }
  const b = el('button', { class: 'btn primary', type: 'button' }, 'Genera codice');
  b.onclick = () => act(async () => {
    const { code } = await call('POST', '/api/telegram/link-code');
    body.replaceChildren(el('p', { class: 'sub' }, 'Invia questo messaggio al tuo bot (vale 10 minuti):'), el('code', { class: 'code' }, `/collega ${code}`));
    const poll = setInterval(async () => {
      const m = await call('GET', '/api/me').catch(() => null);
      if (m?.telegramLinked) { clearInterval(poll); paintTelegram(); paintSettings(await call('GET', '/api/settings')); }
    }, 3000);
    setTimeout(() => clearInterval(poll), 10 * 60_000);
  });
  body.append(el('p', { class: 'sub' }, 'Collega la tua chat per registrare entrate e uscite scrivendo al bot e ricevere i messaggi automatici.'), el('p', { class: 'mt' }, b));
}

// ───────── Calendario e messaggi ─────────
const sf = $('settings-form');
const setError = (text) => { $('settings-error').textContent = text ?? ''; $('settings-error').hidden = !text; };
function paintSettings(s) {
  const g = s.google;
  $('google-status').textContent = !g.configured
    ? 'Per collegare Google serve un client OAuth: imposta GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET nel file .env e riavvia il server (istruzioni nel README).'
    : g.needsReconnect ? `⚠️ Google ha revocato l'accesso${g.email ? ` (${g.email})` : ''}: ricollega il calendario.`
    : g.connected ? `✅ Collegato${g.email ? ` come ${g.email}` : ''}.`
    : 'Non collegato.';
  $('google-connect').hidden = !g.configured || (g.connected && !g.needsReconnect);
  $('google-connect').textContent = g.needsReconnect ? 'Ricollega Google' : 'Collega con Google';
  $('google-remove').hidden = !g.connected;
  $('ical-status').textContent = s.icalSet ? `✅ Collegato (${s.icalHost}). Incolla un nuovo indirizzo per sostituirlo.` : 'Non collegato.';
  $('ical-remove').hidden = !s.icalSet;
  sf.icalUrl.value = '';
  sf.briefingOn.checked = s.briefingOn;
  sf.briefingTime.value = s.briefingTime;
  sf.eventReminderMin.value = String(s.eventReminderMin);
  $('tg-status').textContent = !s.botEnabled
    ? 'Il bot Telegram non è attivo: imposta TELEGRAM_BOT_TOKEN nel file .env e riavvia il server.'
    : !s.telegramLinked ? 'Per ricevere i messaggi collega Telegram qui sopra.'
    : '✅ Telegram collegato.';
  $('briefing-test').disabled = !(s.botEnabled && s.telegramLinked);
}
sf.onsubmit = async (e) => {
  e.preventDefault();
  setError();
  const body = { briefingOn: sf.briefingOn.checked, briefingTime: sf.briefingTime.value, eventReminderMin: Number(sf.eventReminderMin.value) };
  if (sf.icalUrl.value.trim()) body.icalUrl = sf.icalUrl.value.trim();
  const btn = e.submitter;
  if (btn) btn.disabled = true;
  try {
    paintSettings(await call('PUT', '/api/settings', body));
    await call('PUT', '/api/profile', { eveningOn: sf.eveningOn.checked });
    toast('Impostazioni salvate');
  } catch (err) { setError(err.message); }
  if (btn) btn.disabled = false;
};
$('ical-remove').onclick = async () => {
  if (!confirm('Scollegare il calendario iCal?')) return;
  try { paintSettings(await call('PUT', '/api/settings', { icalUrl: '' })); } catch (err) { setError(err.message); }
};
$('google-remove').onclick = async () => {
  if (!confirm('Scollegare Google Calendar? Gli eventi restano nel tuo calendario.')) return;
  try { paintSettings(await call('DELETE', '/api/google')); } catch (err) { setError(err.message); }
};
$('briefing-test').onclick = async (e) => {
  setError();
  e.target.disabled = true;
  try { await call('POST', '/api/briefing/test'); toast('Riepilogo inviato su Telegram'); } catch (err) { setError(err.message); }
  e.target.disabled = false;
};

// esito del collegamento a Google (ritorno dal redirect)
const GOOGLE_RESULT = {
  ok: 'Google Calendar collegato ✅',
  denied: 'Collegamento annullato: non hai dato il permesso',
  rejected: 'Collegamento non riuscito: consenti la modifica degli eventi e riprova',
  unconfigured: 'Google non è configurato sul server (vedi README)',
  busy: 'Troppe richieste, riprova tra poco',
  error: 'Collegamento a Google non riuscito, riprova',
};
const googleResult = new URLSearchParams(location.search).get('google');
if (googleResult) {
  toast(GOOGLE_RESULT[googleResult] ?? GOOGLE_RESULT.error, 6000);
  history.replaceState(null, '', './impostazioni.html#calendario');
}

mountShell();
Promise.all([
  load(),
  paintTelegram(),
  call('GET', '/api/settings').then(paintSettings).then(loadSaldo),
]).then(() => { if (location.hash) document.querySelector(location.hash)?.scrollIntoView(); }).catch((e) => toast(e.message));
