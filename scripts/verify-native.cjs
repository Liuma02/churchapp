// Proves better-sqlite3 loads in Electron and that FTS5 really works.
const Database = require('better-sqlite3');
const db = new Database(':memory:');
db.exec("CREATE VIRTUAL TABLE t USING fts5(x); INSERT INTO t VALUES ('The LORD is my shepherd')");
const hit = db.prepare('SELECT count(*) AS n FROM t WHERE t MATCH ?').get('"my shepherd"').n;
console.log(JSON.stringify({
  electron: process.versions.electron, node: process.versions.node, modules: process.versions.modules,
  sqlite: db.prepare('SELECT sqlite_version() AS v').get().v,
  fts5Compiled: db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') AS v").get().v === 1,
  fts5Query: hit === 1,
}, null, 2));
if (!process.versions.electron || hit !== 1) process.exit(1);
