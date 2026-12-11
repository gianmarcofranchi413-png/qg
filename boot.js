// Versione del telefono: il "server" gira dentro la pagina.
// Le chiamate fetch('/api/...') delle pagine vengono servite da src/routes.js, lo stesso codice del PC,
// su un database SQLite in WebAssembly (sql.js) salvato in IndexedDB. Niente rete, niente server.
// Script classico caricato nel <head> prima di quelli delle pagine, così fetch è già sostituita quando partono.
(() => {
  const BASE = new URL('./', document.currentScript.src).href;
  globalThis.QG_LOCAL = true;
  globalThis.process ??= { env: { TZ: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome' } };
  document.documentElement.classList.add('qg-local');

  // ---------- IndexedDB: chiave "db" = file SQLite, "rev" = versione (cambia a ogni salvataggio) ----------
  const idb = new Promise((resolve, reject) => {
    const r = indexedDB.open('qg', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
  async function idbGet(key) {
    const tx = (await idb).transaction('kv');
    const req = tx.objectStore('kv').get(key);
    await done(tx);
    return req.result;
  }
  async function idbSet(entries) {
    const tx = (await idb).transaction('kv', 'readwrite');
    for (const [k, v] of Object.entries(entries)) tx.objectStore('kv').put(v, k);
    await done(tx);
  }

  const loadScript = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(`Impossibile caricare ${src}`));
    document.head.append(s);
  });

  let SQL, store, appApi, rev;
  const ready = (async () => {
    await loadScript(`${BASE}vendor/sql-wasm.js`);
    SQL = await globalThis.initSqlJs({ locateFile: (f) => `${BASE}vendor/${f}` });
    globalThis.__QG_SQL = SQL;
    globalThis.__QG_DB_BYTES = await idbGet('db');
    rev = await idbGet('rev');
    const { db } = await import(`${BASE}src/db.js`);
    store = db;
    (await import(`${BASE}src/categories.js`)).migrateToPlaces();
    if (!db.prepare('SELECT 1 FROM users').get()) db.prepare("INSERT INTO users (username, password_hash) VALUES ('io', '')").run();
    ({ appApi } = await import(`${BASE}src/routes.js`));
    if (!globalThis.__QG_DB_BYTES) await save();
    navigator.storage?.persist?.().catch(() => {});
    if (oauthBack) await finishGoogle(oauthBack);
  })();
  ready.catch((e) => console.error('[QG]', e));

  async function save() {
    rev = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await idbSet({ db: store.export(), rev });
  }
  // un'altra pagina (o una pagina tornata dalla cronologia) può aver salvato dopo di noi: si ricarica il database
  async function sync() {
    const latest = await idbGet('rev');
    if (latest === rev) return;
    const bytes = await idbGet('db');
    store.raw.close();
    store.raw = new SQL.Database(bytes);
    rev = latest;
  }

  const user = () => store.prepare('SELECT id, username, telegram_chat_id FROM users ORDER BY id LIMIT 1').get();

  // ---------- Google Calendar dal telefono ----------
  // Senza server non si può tenere un refresh token (servirebbe il segreto del client): Google dà al browser
  // un token valido un'ora (flusso "implicit"). Quando scade, alla prima richiesta del calendario si riapre
  // il collegamento con prompt=none: se sei già entrato in Google torna subito indietro, senza chiedere niente.
  const GOOGLE_CLIENT_ID = "164405744179-9hkggolrpl8vjc8erhrf07d99tf0q6nr.apps.googleusercontent.com";
  const OAUTH_KEY = 'qg-google-oauth';
  const REDIRECT = `${BASE}oggi.html`;
  if (GOOGLE_CLIENT_ID && !GOOGLE_CLIENT_ID.startsWith('__')) globalThis.process.env.GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;
  const ls = { get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* facoltativo */ } } };

  function googleAuth({ silent, back, email }) {
    const state = crypto.randomUUID();
    ls.set(OAUTH_KEY, { state, silent, back, at: Date.now() });
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    u.search = new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID, redirect_uri: REDIRECT, response_type: 'token', state,
      scope: 'https://www.googleapis.com/auth/calendar.events email', include_granted_scopes: 'true',
      prompt: silent ? 'none' : 'select_account', ...(email ? { login_hint: email } : {}),
    }).toString();
    location.replace(u.toString());
  }

  // ritorno da Google: #access_token=… oppure #error=…
  const oauthBack = (() => {
    const h = new URLSearchParams(location.hash.slice(1));
    const pending = ls.get(OAUTH_KEY);
    if (!h.get('state') || !pending || h.get('state') !== pending.state) return null;
    localStorage.removeItem(OAUTH_KEY);
    history.replaceState(null, '', location.pathname);
    document.documentElement.style.visibility = 'hidden';   // la pagina sta per cambiare
    return { params: h, ...pending };
  })();

  async function finishGoogle({ params, silent, back }) {
    const u = user();
    const to = (result) => location.replace(silent ? back : `${BASE}impostazioni.html?google=${result}`);
    const token = params.get('access_token');
    if (!token) {
      // prompt=none non basta (non sei entrato in Google su questo iPhone): serve ricollegare a mano
      if (silent) { store.prepare('UPDATE google_accounts SET broken = 1 WHERE user_id = ?').run(u.id); await save(); }
      return to(params.get('error') === 'access_denied' ? 'denied' : 'error');
    }
    if (!String(params.get('scope') ?? '').split(' ').includes('https://www.googleapis.com/auth/calendar.events')) return to('rejected');
    const old = store.prepare('SELECT email FROM google_accounts WHERE user_id = ?').get(u.id);
    let email = old?.email ?? null;
    if (!silent) {
      email = await realFetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { authorization: `Bearer ${token}` } })
        .then((r) => r.json()).then((j) => j.email ?? null).catch(() => email);
    }
    store.prepare(
      `INSERT INTO google_accounts (user_id, email, refresh_token, access_token, expires_at, broken) VALUES (?, ?, '', ?, ?, 0)
       ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, access_token = excluded.access_token, expires_at = excluded.expires_at, broken = 0`
    ).run(u.id, email, token, Date.now() + Number(params.get('expires_in') || 3600) * 1000);
    await save();
    to('ok');
  }

  // prima di leggere o modificare il calendario: se il token è scaduto lo si rinnova (al massimo un tentativo ogni 5 minuti)
  function googleNeedsRenewal(path) {
    if (!/^\/api\/(agenda|events)/.test(path)) return false;
    const g = store.prepare('SELECT * FROM google_accounts WHERE user_id = ?').get(user().id);
    if (!g || g.broken || g.expires_at > Date.now() + 60_000) return false;
    const last = ls.get('qg-google-renew') ?? 0;
    if (Date.now() - last < 5 * 60_000) return false;
    ls.set('qg-google-renew', Date.now());
    googleAuth({ silent: true, back: location.href, email: g.email });
    return true;
  }
  const jsonResponse = (status, data) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

  async function handle(method, url, body) {
    await ready;
    await sync();
    if (url.pathname === '/api/login' || url.pathname === '/api/logout') return jsonResponse(200, { ok: true });
    if (oauthBack || googleNeedsRenewal(url.pathname)) return new Promise(() => {});   // si sta andando su Google
    let r;
    try {
      r = await appApi(user(), method, url, async () => {
        if (body == null || body === '') return {};
        try { return JSON.parse(typeof body === 'string' ? body : await new Response(body).text()); }
        catch { throw Object.assign(new Error('JSON non valido'), { status: 400 }); }
      });
    } catch (e) {
      if (!e.status) console.error('[QG]', e);
      r = { status: e.status || 500, data: { error: e.status ? e.message : `Errore: ${e.message}` } };
    }
    if (method !== 'GET') await save();
    if (!r) return jsonResponse(404, { error: 'Non disponibile sul telefono' });
    if (r.text != null) return new Response(r.text, { status: r.status, headers: r.headers });
    return jsonResponse(r.status, r.data);
  }

  // le richieste vengono servite una alla volta, come in un server con un solo database
  let queue = Promise.resolve();
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init = {}) => {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input), location.href);
    const at = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || at < 0) return realFetch(input, init);
    const local = new URL(url.pathname.slice(at) + url.search, 'http://telefono');
    const method = (init.method || req?.method || 'GET').toUpperCase();
    const run = queue.then(() => handle(method, local, init.body ?? null));
    queue = run.catch(() => {});
    return run;
  };

  // ---------- per la pagina Impostazioni: backup e importazione ----------
  globalThis.QG_PHONE = {
    ready,
    async googleConnect() {
      await ready;
      if (!process.env.GOOGLE_CLIENT_ID) throw new Error('Google non è configurato in questa versione dell\'app');
      googleAuth({ silent: false, back: `${BASE}impostazioni.html` });
    },
    async exportDb() { await ready; await sync(); return store.export(); },
    async importDb(bytes) {
      await ready;
      const notOurs = new Error('Questo file non è un database del Quartier Generale');
      const test = new SQL.Database(bytes);
      try {
        let tables;
        try { tables = test.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'transactions')"); }
        catch { throw notOurs; }
        if ((tables[0]?.values.length ?? 0) < 2) throw notOurs;
        if (!test.exec('SELECT 1 FROM users')[0]) throw new Error('Il file non contiene nessun utente');
      } finally { test.close(); }
      await idbSet({ db: bytes, rev: `import-${Date.now()}` });
    },
  };

  // una pagina ripresa dalla cronologia ha in memoria dati vecchi: meglio ricaricarla
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register(`${BASE}sw.js`).catch((e) => console.warn('[QG] service worker', e));
})();
