// Intestazione comune a tutte le pagine: monogramma QG, menu delle 9 pagine, tema, uscita.
import { $, el, svg } from './lib.js';

export const PAGES = [
  ['./oggi.html', 'Oggi'],
  ['./calendario.html', 'Calendario'],
  ['./entrate.html', 'Entrate e uscite'],
  ['./pocket.html', 'Pocket e obiettivi'],
  ['./risparmi.html', 'Risparmi'],
  ['./todo.html', 'To-do e spesa'],
  ['./scadenze.html', 'Scadenze'],
  ['./recap.html', 'Recap annuale'],
  ['./impostazioni.html', 'Impostazioni'],
];

export async function call(method, path, body) {
  const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.href = './login.html'; return new Promise(() => {}); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Errore');
  return data;
}

// ───────── Tema: chiaro (di base) ↔ scuro ─────────
const THEMES = [['light', 'chiaro'], ['dark', 'scuro']];
const THEME_ICONS = {
  auto: 'M12 3a9 9 0 1 0 0 18V3z M12 3a9 9 0 0 1 0 18',
  light: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  dark: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
};
function paintTheme(b) {
  const cur = document.documentElement.dataset.theme || 'light';
  const label = THEMES.find(([k]) => k === cur)[1];
  b.setAttribute('aria-label', `Tema ${label}. Cambia tema`);
  b.title = `Tema ${label}`;
  const v = svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  v.append(svg('path', { d: THEME_ICONS[cur] }));
  b.replaceChildren(v);
}
function themeButton() {
  const b = el('button', { class: 'btn icon', type: 'button' });
  b.onclick = () => {
    const cur = document.documentElement.dataset.theme || 'light';
    const next = THEMES[(THEMES.findIndex(([k]) => k === cur) + 1) % THEMES.length][0];
    if (next === 'light') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next;
    try { next === 'light' ? localStorage.removeItem('theme') : localStorage.setItem('theme', next); } catch { /* facoltativo */ }
    paintTheme(b);
    document.dispatchEvent(new Event('themechange'));
  };
  paintTheme(b);
  return b;
}

/** Disegna l'intestazione in <header id="qg-head">. Restituisce i dati dell'utente (/api/me). */
export function mountShell() {
  const head = $('qg-head');
  const here = `./${location.pathname.split('/').pop()}`;
  const user = el('span', { class: 'qg-user' });
  const out = el('button', { class: 'btn', type: 'button' }, 'Esci');
  out.onclick = async () => { await call('POST', '/api/logout'); location.href = './login.html'; };
  head.replaceChildren(
    el('div', { class: 'qg-top' },
      el('a', { class: 'qg-mono', href: './oggi.html', 'aria-label': 'Quartier Generale, vai a Oggi' }, 'QG'),
      el('span', { class: 'qg-name' }, 'Quartier Generale'),
      el('span', { class: 'sp' }),
      user, themeButton(), globalThis.QG_LOCAL ? null : out),
    el('nav', { class: 'qg-nav', 'aria-label': 'Pagine' },
      ...PAGES.map(([href, label]) => el('a', { href, 'aria-current': href === here ? 'page' : null }, label))));
  const me = call('GET', '/api/me');
  me.then((m) => { user.textContent = m.username; }).catch(() => {});
  return me;
}

let toastTimer;
export function toast(text, ms = 4000) {
  let t = $('toast');
  if (!t) { t = el('p', { class: 'toast', id: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/**
 * Finestra con un piccolo modulo. fields: [{ name, label, type?, placeholder?, value?, options?: [[value, label]], required?, hint? }]
 * onSubmit(dati) può lanciare un errore: viene mostrato nella finestra, che resta aperta.
 */
export function formDialog({ title, intro, fields, submit = 'Salva', onSubmit, danger }) {
  const dlg = el('dialog', { class: 'formdlg' });
  const err = el('p', { class: 'error', role: 'alert', hidden: true });
  const form = el('form', { class: 'fd' },
    el('h2', {}, title),
    intro ? el('p', { class: 'sub' }, intro) : null,
    ...fields.map((f) => {
      let input;
      if (f.options) {
        input = el('select', { name: f.name }, ...f.options.map(([v, l]) => el('option', { value: v, selected: String(f.value ?? '') === String(v) }, l)));
      } else {
        input = el('input', {
          name: f.name, type: f.type || 'text', placeholder: f.placeholder, required: f.required, autocomplete: 'off',
          inputmode: f.money ? 'decimal' : null, maxlength: f.max ?? 120, step: f.step,
        });
        if (f.value != null) input.value = f.value;
      }
      return el('label', { class: 'fd-f' }, f.label, input, f.hint ? el('small', { class: 'muted' }, f.hint) : null);
    }),
    err,
    el('div', { class: 'fd-actions' },
      danger ? el('button', { class: 'btn', type: 'button', 'data-act': 'danger' }, danger.label) : null,
      el('span', { class: 'sp' }),
      el('button', { class: 'btn', type: 'button', 'data-act': 'cancel' }, 'Annulla'),
      el('button', { class: 'btn primary', type: 'submit' }, submit)));
  dlg.append(form);
  document.body.append(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  form.querySelector('[data-act="cancel"]').onclick = close;
  dlg.addEventListener('cancel', () => setTimeout(() => dlg.remove(), 0));
  const run = async (fn) => {
    err.hidden = true;
    try { await fn(); close(); } catch (e) { err.textContent = e.message; err.hidden = false; }
  };
  if (danger) form.querySelector('[data-act="danger"]').onclick = () => { if (!danger.confirm || confirm(danger.confirm)) run(danger.onClick); };
  form.onsubmit = (e) => { e.preventDefault(); run(() => onSubmit(Object.fromEntries(new FormData(form)))); };
  dlg.showModal();
  form.querySelector('input, select')?.focus();
  return dlg;
}

export const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
export const euro = (v) => String(v / 100).replace('.', ',');   // centesimi → "12,5" per i campi dei moduli
