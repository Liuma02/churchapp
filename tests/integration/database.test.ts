import {
  APPLICATION_MIGRATIONS, BIBLE_MIGRATIONS, ImportError, checkFtsIndex, ensureBundledBible, importDataset, migrate,
  openDatabase, readDataset, schemaVersion, seedBooks, validateDataset, verifyFts5, type Db,
} from '@studio/database';
import { BOOKS, chapterCount } from '@studio/scripture-engine';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const KJV = 'resources/bible/kjv.json';
const dir = mkdtempSync(join(tmpdir(), 'studio-db-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const count = (db: Db, sql: string, ...args: unknown[]): number => (db.prepare(sql).get(...args) as { n: number }).n;
type Json = { translation: Record<string, string>; books: Array<{ number: number; chapters: Array<{ chapter: number; verses: Array<{ verse: number; text: string }> }> }> };
const load = (): Json => JSON.parse(readFileSync(KJV, 'utf8')) as Json;

it('runs inside the Electron runtime', () => expect(process.versions.electron).toMatch(/^43\./));

describe('connections and migrations', () => {
  it('enables WAL, foreign keys and FTS5', () => {
    const db = openDatabase(join(dir, 'fresh', 'a.db'));
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(() => verifyFts5(db)).not.toThrow();
    db.close();
  });
  it.each([['bible', BIBLE_MIGRATIONS, ['books', 'translations', 'verses', 'verses_fts']],
    ['application', APPLICATION_MIGRATIONS, ['presentations', 'presentation_slides', 'scripture_history', 'favourite_scriptures', 'bible_collections', 'app_settings']]] as const)(
    '%s migrations create the tables, are recorded, and run once', (_name, migrations, tables) => {
      const db = openDatabase(':memory:');
      expect(migrate(db, migrations)).toEqual(migrations.map((m) => m.version));
      expect(migrate(db, migrations)).toEqual([]);
      expect(schemaVersion(db)).toBe(migrations.length);
      for (const t of tables) expect(count(db, 'SELECT count(*) AS n FROM sqlite_master WHERE name = ?', t), t).toBe(1);
      db.close();
    });
  it('upgrades step by step and keeps data', () => {
    const db = openDatabase(':memory:');
    migrate(db, APPLICATION_MIGRATIONS.slice(0, 1));
    db.exec("INSERT INTO presentations (name) VALUES ('Sunday')");
    expect(migrate(db, APPLICATION_MIGRATIONS)).toEqual(APPLICATION_MIGRATIONS.slice(1).map((m) => m.version));
    expect(count(db, "SELECT count(*) AS n FROM presentations WHERE name = 'Sunday'")).toBe(1);
    db.close();
  });
  it('gives phones that were paired before a sound channel, and keeps the channels there were', () => {
    const db = openDatabase(':memory:');
    migrate(db, APPLICATION_MIGRATIONS.slice(0, 3));
    db.exec("INSERT INTO phones (name, platform, secret_hash) VALUES ('Balcony', 'android', 'x')");
    const before = count(db, 'SELECT count(*) AS n FROM audio_channels');
    migrate(db, APPLICATION_MIGRATIONS);
    expect(count(db, 'SELECT count(*) AS n FROM audio_channels')).toBe(before + 1);
    expect(count(db, "SELECT count(*) AS n FROM audio_channels WHERE kind = 'input' AND name = 'Balcony' AND device_id = 'phone:1' AND when_shown = 0 AND sync_ms = 0")).toBe(1);
    db.close();
  });
  it('renames Sirach everywhere it was saved, and in the search index', () => {
    const db = openDatabase(':memory:');
    migrate(db, APPLICATION_MIGRATIONS.slice(0, 5));
    db.exec(`INSERT INTO presentations (name) VALUES ('Sunday');
      INSERT INTO presentation_slides (presentation_id, position, translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text, verses_json)
        VALUES (1, 0, 'KJV', 73, 44, 1, 44, 1, 'Sirach 44:1', 'Let us', '[]'), (1, 1, 'KJV', 43, 3, 16, 3, 16, 'John 3:16', 'For God', '[]');
      INSERT INTO favourite_scriptures (translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text) VALUES ('KJV', 73, 1, 1, 1, 30, 'Sirach 1', 'All');
      INSERT INTO scripture_history (kind, query, translation_code) VALUES ('projection', 'Sirach 44:1', 'KJV'), ('search', 'Sirach 44:1', 'KJV');`);
    migrate(db, APPLICATION_MIGRATIONS);
    const list = (sql: string) => (db.prepare(sql).all() as Array<{ x: string }>).map((r) => r.x);
    expect(list('SELECT reference AS x FROM presentation_slides ORDER BY id')).toEqual(['Ecclesiasticus 44:1', 'John 3:16']);
    expect(list('SELECT reference AS x FROM favourite_scriptures')).toEqual(['Ecclesiasticus 1']);
    expect(list('SELECT query AS x FROM scripture_history ORDER BY id')).toEqual(['Ecclesiasticus 44:1', 'Sirach 44:1']); // what was typed stays as typed
    db.close();

    const bible = openDatabase(':memory:');
    migrate(bible, BIBLE_MIGRATIONS.slice(0, 3));
    // As version 0.3.3 left it.
    bible.prepare("INSERT INTO books (book_number, name, abbreviation, testament, chapter_count) VALUES (73, 'Sirach', 'Sir', 'AP', 51)").run();
    importDataset(bible, KJV, { origin: 'bundled' });
    const verses = () => JSON.stringify(bible.prepare('SELECT * FROM verses ORDER BY id').all());
    const before = verses();
    const named = (name: string) => count(bible, 'SELECT count(*) AS n FROM verses_fts WHERE verses_fts MATCH ?', `book_name:${name}`);
    expect(named('sirach')).toBe(1393);
    migrate(bible, BIBLE_MIGRATIONS);
    expect([named('sirach'), named('ecclesiasticus')]).toEqual([0, 1393]);
    expect(bible.prepare('SELECT name, abbreviation FROM books WHERE book_number = 73').get()).toEqual({ name: 'Ecclesiasticus', abbreviation: 'Ecclus' });
    expect(verses() === before).toBe(true);
    checkFtsIndex(bible);
    expect(() => bible.exec("UPDATE books SET name = 'X' WHERE book_number = 73")).toThrow(/cannot be renamed/);
    bible.close();
  });
  it('makes room for the Apocrypha and keeps every slide, favourite and verse', () => {
    const db = openDatabase(':memory:');
    migrate(db, APPLICATION_MIGRATIONS.slice(0, 4));
    db.exec(`INSERT INTO presentations (name) VALUES ('Sunday');
      INSERT INTO bible_collections (name) VALUES ('Hope');
      INSERT INTO presentation_slides (presentation_id, position, translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text, verses_json, theme_id, display_config)
        VALUES (1, 0, 'KJV', 43, 3, 16, 3, 16, 'John 3:16', 'For God', '[]', 'mine', '{"fontScale":1.2}');
      INSERT INTO favourite_scriptures (translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text, collection_id) VALUES ('KJV', 66, 1, 1, 1, 1, 'Revelation 1:1', 'The', 1);`);
    const rows = () => ['presentation_slides', 'favourite_scriptures', 'presentations', 'bible_collections'].map((t) => db.prepare(`SELECT * FROM ${t}`).all());
    const before = rows();
    migrate(db, APPLICATION_MIGRATIONS);
    expect(rows()).toEqual(before);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.exec('UPDATE favourite_scriptures SET book_number = 80');
    expect(() => db.exec('UPDATE favourite_scriptures SET book_number = 81')).toThrow(/CHECK/);
    db.exec('DELETE FROM bible_collections; DELETE FROM presentations');
    expect(count(db, 'SELECT count(*) AS n FROM presentation_slides')).toBe(0);
    expect(count(db, 'SELECT count(*) AS n FROM favourite_scriptures WHERE collection_id IS NULL')).toBe(1);
    db.close();

    const bible = openDatabase(':memory:');
    migrate(bible, BIBLE_MIGRATIONS.slice(0, 2));
    // As an earlier version left it: the 66 books and nothing else.
    const { translation: t, books } = load();
    bible.prepare('INSERT INTO translations (code, name, language, source, licence, version) VALUES (?, ?, ?, ?, ?, ?)').run(t.code, t.name, t.language, t.source, t.licence, t.version);
    const addBook = bible.prepare('INSERT INTO books (book_number, name, abbreviation, testament, chapter_count) VALUES (?, ?, ?, ?, ?)');
    const addVerse = bible.prepare('INSERT INTO verses (translation_id, book_number, chapter, verse, text) VALUES (1, ?, ?, ?, ?)');
    bible.transaction(() => {
      for (const b of BOOKS.slice(0, 66)) addBook.run(b.number, b.name, b.abbreviation, b.testament, chapterCount(b.number));
      for (const b of books.slice(0, 66)) for (const c of b.chapters) for (const v of c.verses) addVerse.run(b.number, c.chapter, v.verse, v.text);
    })();
    const all = () => JSON.stringify(bible.prepare('SELECT * FROM verses ORDER BY id').all());
    const verses = all();
    migrate(bible, BIBLE_MIGRATIONS);
    expect(all() === verses).toBe(true);
    checkFtsIndex(bible);
    expect(count(bible, "SELECT count(*) AS n FROM verses_fts WHERE verses_fts MATCH 'bethlehem'")).toBeGreaterThan(30);
    expect(() => bible.exec('DELETE FROM books')).toThrow(/FOREIGN KEY/);
    expect(() => bible.exec("UPDATE books SET name = 'X' WHERE book_number = 1")).toThrow(/cannot be renamed/);
    bible.close();
  });
  it('rolls back a failing migration completely', () => {
    const db = openDatabase(':memory:');
    expect(() => migrate(db, [{ version: 1, name: 'bad', sql: 'CREATE TABLE half (a); CREATE TABLE half (a);' }])).toThrow();
    expect(count(db, "SELECT count(*) AS n FROM sqlite_master WHERE name = 'half'")).toBe(0);
    expect(schemaVersion(db)).toBe(0);
    db.close();
  });
  it('refuses a newer or altered schema', () => {
    const db = openDatabase(':memory:');
    migrate(db, APPLICATION_MIGRATIONS);
    expect(() => migrate(db, APPLICATION_MIGRATIONS.slice(0, 1))).toThrow(/newer version/);
    expect(() => migrate(db, [{ ...APPLICATION_MIGRATIONS[0]!, sql: 'SELECT 1' }, ...APPLICATION_MIGRATIONS.slice(1)])).toThrow(/differs/);
    db.close();
  });
});

describe('dataset validation', () => {
  const problems = (change: (d: Json) => void) => { const d = load(); change(d); return validateDataset(readDataset(d)); };
  it('accepts the bundled KJV', () => expect(validateDataset(readDataset(load()))).toEqual({ valid: true, translation: 'KJV', books: 80, chapters: 1362, verses: 36822, errors: [], errorCount: 0 }));
  it('accepts the 66 books alone, but not part of an Apocrypha book', () => {
    const d = load();
    const all = d.books;
    d.books = all.slice(0, 66);
    expect(validateDataset(readDataset(d))).toMatchObject({ valid: true, books: 66, chapters: 1189, verses: 31102 });
    d.books = all;
    d.books[70]!.chapters.shift();
    expect(validateDataset(readDataset(d)).errors).toEqual(['Rest of Esther 10: chapter is missing']);
  });
  it.each([
    ['a missing book', (d: Json) => { d.books.splice(7, 1); }, 'Ruth: book is missing'],
    ['a missing chapter', (d: Json) => { d.books[0]!.chapters.pop(); }, 'Genesis 50: chapter is missing'],
    ['a missing verse', (d: Json) => { d.books[42]!.chapters[2]!.verses.splice(15, 1); }, 'John 3:16: verse is missing'],
    ['a duplicate verse', (d: Json) => { d.books[42]!.chapters[2]!.verses.push({ verse: 16, text: 'again' }); }, 'John 3:16: duplicate verse'],
    ['a verse that does not exist', (d: Json) => { d.books[42]!.chapters[2]!.verses.push({ verse: 37, text: 'extra' }); }, 'John 3:37: verse is out of range'],
    ['empty text', (d: Json) => { d.books[0]!.chapters[0]!.verses[0]!.text = '  '; }, 'Genesis 1:1: empty text'],
  ])('detects %s', (_what, change, message) => {
    const report = problems(change);
    expect(report.valid).toBe(false);
    expect(report.errors).toContain(message);
  });
});

describe('KJV import and index', () => {
  let db: Db;
  const progress: number[] = [];
  beforeAll(() => {
    db = openDatabase(join(dir, 'bible.db'));
    migrate(db, BIBLE_MIGRATIONS);
    expect(ensureBundledBible(db, KJV, (p) => progress.push(p.done))).toMatchObject({ status: 'imported', inserted: 36822 });
  });
  afterAll(() => db.close());

  it('stores the complete dataset with provenance', () => {
    expect(count(db, 'SELECT count(*) AS n FROM books')).toBe(80);
    expect(count(db, 'SELECT count(*) AS n FROM verses')).toBe(36822);
    expect(count(db, 'SELECT count(*) AS n FROM verses_fts')).toBe(36822);
    expect(count(db, 'SELECT count(DISTINCT book_number * 1000 + chapter) AS n FROM verses')).toBe(1362);
    expect(db.prepare('SELECT * FROM translations').get()).toMatchObject({ code: 'KJV', licence: expect.stringContaining('Public Domain'), source: expect.stringContaining('eBible.org') });
    expect(progress.length).toBeGreaterThan(20);
    expect(progress.at(-1)).toBe(36822);
  });
  it('stores exactly the text of the dataset, verse by verse', () => {
    const stored = db.prepare('SELECT book_number AS b, chapter AS c, verse AS v, text FROM verses ORDER BY 1, 2, 3').all() as Array<{ b: number; c: number; v: number; text: string }>;
    const source = load().books.flatMap((b) => b.chapters.flatMap((c) => c.verses.map((v) => ({ b: b.number, c: c.chapter, v: v.verse, text: v.text }))));
    expect(stored).toEqual(source);
  });
  it('imports again without duplicates or changed ids', () => {
    const id = count(db, 'SELECT id AS n FROM verses WHERE book_number = 43 AND chapter = 3 AND verse = 16');
    expect(ensureBundledBible(db, KJV)).toBeNull();
    expect(importDataset(db, KJV, { origin: 'bundled' }).status).toBe('unchanged');
    const edited = load();
    edited.books[42]!.chapters[2]!.verses[15]!.text = 'Zyzzyva marker text';
    const path = join(dir, 'edited.json');
    writeFileSync(path, JSON.stringify(edited));
    expect(importDataset(db, path, { origin: 'user' })).toMatchObject({ status: 'imported', inserted: 0, updated: 1, removed: 0 });
    expect(count(db, "SELECT count(*) AS n FROM verses_fts WHERE verses_fts MATCH 'zyzzyva'")).toBe(1);
    expect(ensureBundledBible(db, KJV), 'a user dataset is not overwritten at startup').toBeNull();
    expect(importDataset(db, KJV, { origin: 'bundled' })).toMatchObject({ inserted: 0, updated: 1 });
    expect(count(db, "SELECT count(*) AS n FROM verses_fts WHERE verses_fts MATCH 'zyzzyva'")).toBe(0);
    expect(count(db, 'SELECT id AS n FROM verses WHERE book_number = 43 AND chapter = 3 AND verse = 16')).toBe(id);
    expect(count(db, 'SELECT count(*) AS n FROM verses')).toBe(36822);
  });
  it('adds the Apocrypha to a KJV without it, leaving every verse and its id alone', () => {
    const old = openDatabase(':memory:');
    migrate(old, BIBLE_MIGRATIONS);
    const d = load();
    d.books = d.books.slice(0, 66);
    const path = join(dir, 'before.json');
    writeFileSync(path, JSON.stringify(d));
    expect(importDataset(old, path, { origin: 'bundled' })).toMatchObject({ inserted: 31102 });
    const rows = (): string => JSON.stringify(old.prepare('SELECT id, book_number, chapter, verse, text FROM verses WHERE book_number <= 66 ORDER BY id').all());
    const before = rows();
    expect(ensureBundledBible(old, KJV)).toMatchObject({ status: 'imported', inserted: 5720, updated: 0, removed: 0 });
    expect(rows() === before).toBe(true);
    expect(count(old, "SELECT count(*) AS n FROM verses_fts WHERE verses_fts MATCH 'maccabeus'")).toBeGreaterThan(10);
    old.close();
  });
  it('leaves the database untouched when a dataset is invalid', () => {
    const broken = load();
    broken.books[0]!.chapters[0]!.verses[0]!.text = 'changed';
    broken.books.splice(65, 1);
    const path = join(dir, 'broken.json');
    writeFileSync(path, JSON.stringify(broken));
    let error: unknown;
    try { importDataset(db, path, { origin: 'user' }); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(ImportError);
    expect((error as ImportError).report?.errors).toContain('Revelation: book is missing');
    expect(count(db, "SELECT count(*) AS n FROM verses WHERE text = 'changed'")).toBe(0);
    writeFileSync(path, '{ nope');
    expect(() => importDataset(db, path, { origin: 'user' })).toThrow(/could not be read/);
  });
  it('accepts the flat layout with book names', () => {
    const d = load();
    const { books } = d;
    const names = new Map((db.prepare('SELECT book_number AS n, name FROM books').all() as Array<{ n: number; name: string }>).map((r) => [r.n, r.name]));
    const path = join(dir, 'flat.json');
    writeFileSync(path, JSON.stringify({ translation: { ...d.translation, code: 'KJVB' }, verses: books.flatMap((b) => b.chapters.flatMap((c) => c.verses.map((v) => ({ book: names.get(b.number), chapter: c.chapter, ...v })))) }));
    const other = openDatabase(':memory:');
    migrate(other, BIBLE_MIGRATIONS);
    expect(importDataset(other, path, { origin: 'user' })).toMatchObject({ status: 'imported', inserted: 36822 });
    other.close();
  });

  it('enforces keys and uniqueness', () => {
    const insert = db.prepare('INSERT INTO verses (translation_id, book_number, chapter, verse, text) VALUES (?, ?, ?, ?, ?)');
    expect(() => insert.run(1, 43, 3, 16, 'duplicate')).toThrow(/UNIQUE/);
    expect(() => insert.run(99, 43, 3, 16, 'orphan')).toThrow(/FOREIGN KEY/);
    expect(() => insert.run(1, 81, 1, 1, 'no such book')).toThrow(/FOREIGN KEY/);
    expect(() => db.exec('DELETE FROM translations')).toThrow(/FOREIGN KEY/);
    expect(db.pragma('foreign_key_check')).toEqual([]);
  });
  it('keeps the index in step with inserts, updates and deletes', () => {
    const hits = (word: string): number => count(db, 'SELECT count(*) AS n FROM verses_fts WHERE verses_fts MATCH ?', word);
    db.exec('BEGIN');
    const row = db.prepare('SELECT * FROM verses WHERE book_number = 66 AND chapter = 22 AND verse = 21').get() as Record<string, unknown>;
    db.prepare('UPDATE verses SET text = ? WHERE id = ?').run('quixotic', row.id);
    expect(hits('quixotic')).toBe(1);
    db.prepare('DELETE FROM verses WHERE id = ?').run(row.id);
    expect(hits('quixotic')).toBe(0);
    checkFtsIndex(db);
    db.prepare('INSERT INTO verses (id, translation_id, book_number, chapter, verse, text) VALUES (@id, @translation_id, @book_number, @chapter, @verse, @text)').run(row);
    checkFtsIndex(db);
    db.exec('ROLLBACK');
    checkFtsIndex(db);
  });
  it('uses the reference index', () => {
    const plan = db.prepare('EXPLAIN QUERY PLAN SELECT text FROM verses WHERE translation_id = 1 AND book_number = 43 AND chapter = 3 AND verse = 16').all() as Array<{ detail: string }>;
    expect(plan.map((p) => p.detail).join()).toMatch(/SEARCH verses USING INDEX/);
  });
  it('seeds books idempotently', () => { seedBooks(db); expect(count(db, 'SELECT count(*) AS n FROM books')).toBe(80); });
});
