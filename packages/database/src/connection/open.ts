import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = Database.Database;

export class DatabaseError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'DatabaseError';
  }
}

export interface OpenOptions { readonly?: boolean }

export function openDatabase(path: string, options: OpenOptions = {}): Db {
  if (path !== ':memory:' && !options.readonly) mkdirSync(dirname(path), { recursive: true });
  if (options.readonly && !existsSync(path)) throw new DatabaseError('NOT_FOUND', `There is no database at ${path}`);
  const db = new Database(path, { readonly: options.readonly ?? false, timeout: 5000 });
  try {
    if (!options.readonly) {
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = NORMAL');
    }
    db.pragma('foreign_keys = ON');
    db.pragma('trusted_schema = OFF');
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/** Runs a real FTS5 query; a compile option alone would not prove the module works. */
export function verifyFts5(db: Db): void {
  try {
    db.exec("CREATE VIRTUAL TABLE temp.fts5_probe USING fts5(x); INSERT INTO temp.fts5_probe VALUES ('the lord is my shepherd');");
    const row = db.prepare('SELECT count(*) AS n FROM temp.fts5_probe WHERE fts5_probe MATCH ?').get('"my shepherd"') as { n: number };
    if (row.n !== 1) throw new Error('the probe query returned no match');
  } catch (error) {
    throw new DatabaseError('FTS5_UNAVAILABLE', `SQLite full-text search is not available: ${(error as Error).message}`);
  } finally {
    db.exec('DROP TABLE IF EXISTS temp.fts5_probe');
  }
}
