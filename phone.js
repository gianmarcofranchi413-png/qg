// Aggiunte della versione del telefono alle pagine: backup e importazione dei dati, export CSV.
import { el } from './lib.js';

const P = globalThis.QG_PHONE;

function msg(text) {
  let t = document.getElementById('toast');
  if (!t) { t = el('p', { class: 'toast', id: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = text;
  t.hidden = false;
  setTimeout(() => { t.hidden = true; }, 5000);
}

// Su iPhone il modo affidabile per "salvare" un file è il menu Condividi (Salva su File, AirDrop, Mail…)
async function giveFile(bytes, name, type) {
  const file = new File([bytes], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(file), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

// collegamento a Google: sul PC è un link al server, qui lo fa boot.js direttamente con Google
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('a[href*="api/google/connect"]')) return;
  e.preventDefault();
  P.googleConnect().catch((err) => msg(err.message));
});

// export CSV: è un link, quindi non passa da fetch; lo si genera qui
document.addEventListener('click', async (e) => {
  const a = e.target.closest?.('a[href*="api/export.csv"]');
  if (!a) return;
  e.preventDefault();
  const r = await fetch('/api/export.csv');
  await giveFile(await r.arrayBuffer(), 'entrate-uscite.csv', 'text/csv');
});

function phonePanel() {
  const pick = el('input', { type: 'file', accept: '.db,.sqlite,application/octet-stream,application/vnd.sqlite3', hidden: true });
  const backup = el('button', { class: 'btn primary', type: 'button' }, 'Salva un backup');
  const restore = el('button', { class: 'btn', type: 'button' }, 'Importa un file');
  backup.onclick = async () => {
    try { await giveFile(await P.exportDb(), `qg-backup-${stamp()}.db`, 'application/vnd.sqlite3'); }
    catch (err) { msg(err.message); }
  };
  restore.onclick = () => pick.click();
  pick.onchange = async () => {
    const f = pick.files[0];
    pick.value = '';
    if (!f) return;
    if (!confirm(`Sostituire tutti i dati di questo telefono con quelli di "${f.name}"? Quelli attuali vanno persi (salva prima un backup).`)) return;
    try {
      await P.importDb(new Uint8Array(await f.arrayBuffer()));
      location.reload();
    } catch (err) { msg(err.message); }
  };
  return el('section', { class: 'panel', id: 'telefono', 'aria-labelledby': 'h-phone' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'h-phone' }, 'Dati sul telefono')),
    el('p', { class: 'sub' }, 'I dati stanno solo su questo iPhone e l\'app funziona anche senza internet. ',
      'Salva un backup ogni tanto (su File o iCloud Drive): se cancelli l\'app dalla Home o i dati di Safari, i dati si perdono.'),
    el('p', { class: 'sub' }, 'Per portare qui i dati del PC: sul PC apri ', el('b', {}, 'Impostazioni → Export e backup → File per il telefono'),
      ', manda il file all\'iPhone (AirDrop, mail, iCloud Drive) e poi tocca «Importa un file».'),
    el('p', { class: 'mt row-btns' }, backup, ' ', restore, pick));
}

if (location.pathname.endsWith('/impostazioni.html')) {
  const exp = document.getElementById('export');
  exp?.querySelector('.sub')?.replaceChildren('Tutte le operazioni in un file che si apre con Excel o Numbers.');
  exp?.before(phonePanel());
}
