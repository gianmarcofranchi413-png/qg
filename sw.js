// Service worker della versione del telefono: tiene tutti i file dell'app in cache, così si apre anche offline,
// e restituisce i file .ics per il Calendario (vedi public/ics.js).
const VERSION = "qg-3f71a532df71";
const FILES = ["./","./apple-touch-icon.png","./boot.js","./calendario.html","./calendario.js","./charts.js","./entrate.html","./entrate.js","./fonts/schibsted-grotesk.woff2","./fonts/silkscreen.woff2","./game.css","./icon-192.png","./icon-512.png","./icon.svg","./ics.js","./impostazioni.css","./impostazioni.html","./impostazioni.js","./index.html","./lib.js","./login.html","./manifest.webmanifest","./money-ui.js","./oggi.css","./oggi.html","./oggi.js","./pages.css","./phone.css","./phone.js","./pocket.html","./pocket.js","./recap.html","./recap.js","./risparmi.html","./risparmi.js","./scadenze.html","./scadenze.js","./shell.js","./shim/node.js","./shim/sqlite.js","./src/agenda.js","./src/auth.js","./src/bot-money.js","./src/calendar.js","./src/categories.js","./src/db.js","./src/evening.js","./src/event-todos.js","./src/google.js","./src/messages.js","./src/money-api.js","./src/money.js","./src/parser.js","./src/planner-api.js","./src/planner.js","./src/prices.js","./src/recap.js","./src/recurring.js","./src/routes.js","./src/telegram.js","./src/time.js","./src/when.js","./style.css","./theme.js","./todo.html","./todo.js","./vendor/LICENSE-sql.js","./vendor/sql-wasm.js","./vendor/sql-wasm.wasm"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  if (url.pathname.endsWith('/evento.ics')) {
    const name = (url.searchParams.get('nome') || 'evento').replace(/[^\w-]/g, '');
    e.respondWith(new Response(url.searchParams.get('ics') || '', {
      headers: { 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `inline; filename="${name}.ics"` },
    }));
    return;
  }
  // prima la cache (l'app si apre subito e offline), altrimenti la rete
  e.respondWith(caches.open(VERSION)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
