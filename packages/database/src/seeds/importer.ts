import { BOOKS, chapterCount } from '@studio/scripture-engine';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseError, type Db } from '../connection/open';
import { readDataset, validateDataset, type ValidationReport } from './dataset';

export interface ImportProgress { done: number; total: number; label: string }
export interface ImportOptions { origin: 'bundled' | 'user'; onProgress?: (progress: ImportProgress) => void }
export interface ImportResult {
  status: 'imported' | 'unchanged';
  report: ValidationReport;
  inserted: number;
  updated: number;
  removed: number;
  sha256: string;
}

export class ImportError extends DatabaseError {
  constructor(message: string, readonly report: ValidationReport | null = null) {
    super('IMPORT_FAILED', message);
  }
}

export function seedBooks(db: Db): void {
  const insert = db.prepare('INSERT INTO books (book_number, name, abbreviation, testament, chapter_count) VALUES (?, ?, ?, ?, ?) ON CONFLICT (book_number) DO NOTHING');
  db.transaction(() => { for (const b of BOOKS) insert.run(b.number, b.name, b.abbreviation, b.testament, chapterCount(b.number)); })();
}

interface LastImport { origin: string; sha256: string; verses: number; expected: number }
function lastImport(db: Db, code: string): LastImport | undefined {
  return db.prepare(`
    SELECT i.origin, i.sha256, i.verse_count AS expected, (SELECT count(*) FROM verses v WHERE v.translation_id = t.id) AS verses
    FROM translations t JOIN dataset_imports i ON i.translation_id = t.id
    WHERE t.code = ? ORDER BY i.id DESC LIMIT 1`).get(code) as LastImport | undefined;
}

/**
 * Validates a dataset file, then imports it in one transaction: either everything is stored or
 * nothing changes. Verses are matched by reference, so importing again never duplicates them.
 */
export function importDataset(db: Db, path: string, options: ImportOptions): ImportResult {
  const progress = options.onProgress ?? (() => undefined);
  progress({ done: 0, total: 0, label: 'Reading dataset' });
  let raw: Buffer;
  let dataset;
  try {
    raw = readFileSync(path);
    dataset = readDataset(JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ImportError(`The dataset could not be read: ${detail.slice(0, 400)}`);
  }
  const sha256 = createHash('sha256').update(raw).digest('hex');

  progress({ done: 0, total: dataset.verses.length, label: 'Checking books, chapters and verses' });
  const report = validateDataset(dataset);
  if (!report.valid) {
    throw new ImportError(`The dataset failed validation with ${report.errorCount} ${report.errorCount === 1 ? 'problem' : 'problems'}. First: ${report.errors[0]}`, report);
  }

  const { translation, verses, titles } = dataset;
  const last = lastImport(db, translation.code);
  if (last && last.sha256 === sha256 && last.verses === last.expected) {
    return { status: 'unchanged', report, inserted: 0, updated: 0, removed: 0, sha256 };
  }

  seedBooks(db);
  const result = db.transaction((): Omit<ImportResult, 'status' | 'report' | 'sha256'> => {
    const { id } = db.prepare(`
      INSERT INTO translations (code, name, language, source, licence, version) VALUES (@code, @name, @language, @source, @licence, @version)
      ON CONFLICT (code) DO UPDATE SET name = excluded.name, language = excluded.language, source = excluded.source, licence = excluded.licence, version = excluded.version
      RETURNING id`).get(translation) as { id: number };
    const count = db.prepare('SELECT count(*) AS n FROM verses WHERE translation_id = ?');
    const before = (count.get(id) as { n: number }).n;
    const upsert = db.prepare(`
      INSERT INTO verses (translation_id, book_number, chapter, verse, text) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (translation_id, book_number, chapter, verse) DO UPDATE SET text = excluded.text WHERE text <> excluded.text`);
    let changed = 0;
    verses.forEach((v, i) => {
      changed += upsert.run(id, v.bookNumber, v.chapter, v.verse, v.text).changes;
      if (i % 1000 === 0) progress({ done: i, total: verses.length, label: `Importing ${BOOKS[v.bookNumber - 1]!.name}` });
    });
    // The dataset is complete, so any extra row belongs to an older one.
    let removed = 0;
    const after = (count.get(id) as { n: number }).n;
    if (after > verses.length) {
      const keep = new Set(verses.map((v) => `${v.bookNumber}.${v.chapter}.${v.verse}`));
      const remove = db.prepare('DELETE FROM verses WHERE id = ?');
      for (const row of db.prepare('SELECT id, book_number AS b, chapter AS c, verse AS v FROM verses WHERE translation_id = ?').all(id) as Array<{ id: number; b: number; c: number; v: number }>) {
        if (!keep.has(`${row.b}.${row.c}.${row.v}`)) removed += remove.run(row.id).changes;
      }
    }
    db.prepare('DELETE FROM chapter_titles WHERE translation_id = ?').run(id);
    const addTitle = db.prepare('INSERT INTO chapter_titles (translation_id, book_number, chapter, title) VALUES (?, ?, ?, ?)');
    for (const t of titles) addTitle.run(id, t.bookNumber, t.chapter, t.title);
    db.prepare('INSERT INTO dataset_imports (translation_id, origin, sha256, verse_count) VALUES (?, ?, ?, ?)').run(id, options.origin, sha256, verses.length);
    progress({ done: verses.length, total: verses.length, label: 'Verifying the search index' });
    checkFtsIndex(db);
    const inserted = after - before;
    return { inserted, updated: changed - inserted, removed };
  }).immediate();
  db.exec("INSERT INTO verses_fts(verses_fts) VALUES ('optimize')");
  db.pragma('optimize');
  return { status: 'imported', report, sha256, ...result };
}

/** Throws when the full-text index disagrees with the verses table. */
export function checkFtsIndex(db: Db): void {
  try {
    db.exec("INSERT INTO verses_fts(verses_fts, rank) VALUES ('integrity-check', 1)");
  } catch (error) {
    throw new DatabaseError('INDEX_CORRUPT', `The search index does not match the stored verses: ${(error as Error).message}`);
  }
}

/** Imports the bundled KJV on first run, after an interrupted import, or when a new edition ships. */
export function ensureBundledBible(db: Db, path: string, onProgress?: (progress: ImportProgress) => void): ImportResult | null {
  const last = lastImport(db, 'KJV');
  if (last && last.verses === last.expected) {
    if (last.origin === 'user') return null; // the operator chose their own copy
    if (last.sha256 === createHash('sha256').update(readFileSync(path)).digest('hex')) return null;
  }
  return importDataset(db, path, { origin: 'bundled', ...(onProgress ? { onProgress } : {}) });
}
