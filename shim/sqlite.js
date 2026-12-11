// Sostituto di `node:sqlite` per la versione del telefono: stessa interfaccia usata da src/ (DatabaseSync,
// prepare().run/get/all, exec), costruita su sql.js (SQLite compilato in WebAssembly).
// Prima di importare src/db.js va impostato globalThis.__QG_SQL (il modulo sql.js inizializzato) e, se c'è
// un database salvato, globalThis.__QG_DB_BYTES (Uint8Array).

const bindable = (v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v);

export class DatabaseSync {
  constructor() {
    const SQL = globalThis.__QG_SQL;
    if (!SQL) throw new Error('sql.js non inizializzato');
    const bytes = globalThis.__QG_DB_BYTES;
    this.raw = bytes ? new SQL.Database(bytes) : new SQL.Database();
    globalThis.__QG_DB = this;
  }
  exec(sql) { this.raw.exec(sql); }
  prepare(sql) { return new StatementSync(this, sql); }
  close() { this.raw.close(); }
  /** Contenuto del database come file SQLite (per salvarlo o esportarlo). */
  export() { return this.raw.export(); }
}

// Le istruzioni sql.js vengono preparate e liberate a ogni esecuzione: db.export() libera quelle aperte,
// mentre src/ può tenere un'istruzione preparata a lungo.
class StatementSync {
  constructor(db, sql) { this.db = db; this.sql = sql; }
  #with(params, fn) {
    const s = this.db.raw.prepare(this.sql);
    try {
      if (params.length) s.bind(params.map(bindable));
      return fn(s);
    } finally { s.free(); }
  }
  run(...params) {
    this.#with(params, (s) => { while (s.step()); });
    const changes = this.db.raw.getRowsModified();
    const lastInsertRowid = this.db.raw.exec('SELECT last_insert_rowid()')[0].values[0][0];
    return { changes, lastInsertRowid };
  }
  get(...params) { return this.#with(params, (s) => (s.step() ? s.getAsObject() : undefined)); }
  all(...params) {
    return this.#with(params, (s) => { const rows = []; while (s.step()) rows.push(s.getAsObject()); return rows; });
  }
  *iterate(...params) { yield* this.all(...params); }
}
