import { createHash } from 'node:crypto';
import { DatabaseError, type Db } from '../connection/open';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  /** Set when the migration replaces a table that others refer to. The references are checked before it is kept. */
  replacesTables?: boolean;
}

export const checksum = (migration: Migration): string => createHash('sha256').update(migration.sql).digest('hex');

export function schemaVersion(db: Db): number {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!table) return 0;
  return (db.prepare('SELECT coalesce(max(version), 0) AS v FROM schema_migrations').get() as { v: number }).v;
}

/** Applies pending migrations in order, each in its own transaction. Returns the versions applied. */
export function migrate(db: Db, migrations: readonly Migration[]): number[] {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Migration ${m.name} should be version ${i + 1}, not ${m.version}`);
  });
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ) STRICT`);
  const applied = db.prepare('SELECT version, checksum FROM schema_migrations ORDER BY version').all() as Array<{ version: number; checksum: string }>;
  const newest = applied.at(-1)?.version ?? 0;
  if (newest > migrations.length) {
    throw new DatabaseError('SCHEMA_TOO_NEW', `This database was created by a newer version of Production Studio (schema ${newest}, this version supports ${migrations.length}).`);
  }
  for (const row of applied) {
    const migration = migrations[row.version - 1];
    if (!migration || checksum(migration) !== row.checksum) {
      throw new DatabaseError('MIGRATION_CHANGED', `Migration ${row.version} differs from the one this database was built with.`);
    }
  }
  const done: number[] = [];
  for (const migration of migrations.slice(newest)) {
    const apply = db.transaction(() => {
      db.exec(migration.sql);
      if (migration.replacesTables && (db.pragma('foreign_key_check') as unknown[]).length > 0) throw new DatabaseError('MIGRATION_FAILED', `Migration ${migration.version} would have broken links between records.`);
      db.prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)').run(migration.version, migration.name, checksum(migration));
    });
    // SQLite ignores these two settings inside a transaction, so they are changed around it.
    if (migration.replacesTables) { db.pragma('foreign_keys = OFF'); db.pragma('legacy_alter_table = ON'); }
    try { apply.immediate(); } finally {
      if (migration.replacesTables) { db.pragma('legacy_alter_table = OFF'); db.pragma('foreign_keys = ON'); }
    }
    done.push(migration.version);
  }
  return done;
}
