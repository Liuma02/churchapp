import { APPLICATION_MIGRATIONS, DatabaseService, migrate, openDatabase, schemaVersion } from '@studio/database';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const KJV = 'resources/bible/kjv.json';
const dir = mkdtempSync(join(tmpdir(), 'studio-service-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
type Json = { books: Array<{ number: number; chapters: Array<{ chapter: number; verses: Array<{ verse: number; text: string }> }> }> };
const load = (): Json => JSON.parse(readFileSync(KJV, 'utf8')) as Json;

it('keeps a copy of the operator\'s data from before an upgrade', () => {
  const directory = join(dir, 'upgrade');
  const old = openDatabase(join(directory, 'application.db'));
  migrate(old, APPLICATION_MIGRATIONS.slice(0, 4));
  old.exec("INSERT INTO presentations (name) VALUES ('Sunday')");
  old.close();
  const service = new DatabaseService({ directory, bundledBible: KJV });
  expect(service.run('presentations.list', undefined).map((p) => p.name)).toEqual(['Sunday']);
  service.close();
  const copy = openDatabase(join(directory, 'application.before-schema-5.db'), { readonly: true });
  expect(schemaVersion(copy)).toBe(4);
  expect(copy.prepare('SELECT name FROM presentations').all()).toEqual([{ name: 'Sunday' }]);
  copy.close();
});

describe('database service', () => {
  const directory = join(dir, 'service');
  let service: DatabaseService;
  const open = (): DatabaseService => new DatabaseService({ directory, bundledBible: KJV });
  beforeAll(() => { service = open(); });
  afterAll(() => service.close());
  const search = (query: string, mode: 'auto' | 'reference' | 'phrase' | 'keyword' | 'any' = 'auto', extra = {}) => service.run('bible.search', { query, mode, translation: 'KJV', ...extra });
  const john316 = { bookNumber: 43, chapterStart: 3, verseStart: 16, chapterEnd: 3, verseEnd: 16 };

  it('rejects unknown operations and invalid input', () => {
    expect(() => service.run('sql.exec' as never, {} as never)).toThrow(/Unknown operation/);
    expect(() => service.run('constructor' as never, {} as never)).toThrow(/Unknown operation/);
    expect(() => service.run('bible.chapter', { translation: "KJV'; DROP TABLE verses", bookNumber: 1, chapter: 1 })).toThrow(/translation/);
    expect(() => service.run('bible.chapter', { translation: 'KJV', bookNumber: 81, chapter: 1 })).toThrow();
    expect(() => service.run('bible.chapter', { translation: 'NIV', bookNumber: 1, chapter: 1 })).toThrow(/not installed/);
  });

  describe('search', () => {
    it('resolves references', () => {
      const r = search('jn 3 16');
      expect(r).toMatchObject({ interpretation: 'reference', total: 1, references: [{ label: 'John 3:16', reference: john316 }] });
      expect(r.hits[0]!.text).toMatch(/^For God so loved the world/);
      expect(search('Matthew 5:3-12').total).toBe(10);
      expect(search('John 3:16; Rom 8:28').hits.map((h) => h.bookName)).toEqual(['John', 'Romans']);
    });
    it('reports a bad or ambiguous reference instead of searching for it', () => {
      expect(search('John 3:99').problem?.message).toMatch(/36 verses/);
      expect(search('Ju 3').problem?.candidates).toEqual(['Judges 3', 'Jude 3']);
    });
    it.each([
      ['"The Lord is my shepherd"', 'phrase', 'Psalms 23:1'], ['"For God so loved the world"', 'phrase', 'John 3:16'], ['Faith without works', 'phrase', 'James 2:20'],
    ])('%s', (query, interpretation, first) => {
      const r = search(query);
      expect(r.interpretation).toBe(interpretation);
      expect(r.hits.map((h) => `${h.bookName} ${h.chapter}:${h.verse}`)).toContain(first);
    });
    it('is honest that "Love is patient" is not KJV wording, and says where to look', () => {
      expect(search('"Love is patient"')).toMatchObject({ total: 0, hits: [], modernWording: '1 Corinthians 13:4' });
    });
    it('agrees exactly with a scan of every verse', () => {
      const verses = load().books.flatMap((b) => b.chapters.flatMap((c) => c.verses.map((v) => ({ b: b.number, words: ` ${v.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `, joined: ` ${v.text.toLowerCase().replace(/-/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} ` }))));
      const has = (v: (typeof verses)[number], w: string): boolean => v.words.includes(` ${w} `) || v.joined.includes(` ${w} `);
      for (const q of ['shepherd', 'faith works', 'grace peace', 'bethlehem', 'mercy endureth for ever', 'selah', 'the']) {
        expect(search(q, 'keyword').total, q).toBe(verses.filter((v) => q.split(' ').every((w) => has(v, w))).length);
        expect(search(q, 'phrase').total, `"${q}"`).toBe(verses.filter((v) => has(v, q)).length);
        expect(search(q, 'any').total, `any ${q}`).toBe(verses.filter((v) => q.split(' ').some((w) => has(v, w))).length);
        expect(search(q, 'phrase', { bookNumber: 19 }).total, `${q} in Psalms`).toBe(verses.filter((v) => v.b === 19 && has(v, q)).length);
      }
    });
    it('pages without gaps or repeats', () => {
      const all = [0, 50, 100, 150].flatMap((offset) => search('shepherd sheep', 'any', { limit: 50, offset }).hits).map((h) => `${h.bookNumber}.${h.chapter}.${h.verse}`);
      expect(new Set(all).size).toBe(all.length);
      expect(all.length).toBe(Math.min(200, search('shepherd sheep', 'any').total));
    });
    it('falls back to word beginnings, and says so', () => expect(search('shepher', 'keyword')).toMatchObject({ interpretation: 'prefix' }));
    it.each(['"', '*', 'a" OR 1=1 --', 'NEAR(', "'; DROP TABLE verses;", '{text}:', '^love', 'AND OR NOT', '\u0000', '😀', ''])('survives hostile input %j', (q) => {
      for (const mode of ['auto', 'reference', 'phrase', 'keyword', 'any'] as const) expect(() => search(q, mode)).not.toThrow();
      expect(() => service.run('bible.suggest', { query: q, translation: 'KJV' })).not.toThrow();
    });
    it('suggests references, books and choices', () => {
      const s = (query: string) => service.run('bible.suggest', { query, translation: 'KJV' });
      expect(s('jn 3 16')[0]).toMatchObject({ kind: 'reference', label: 'John 3:16' });
      expect(s('phil').filter((x) => x.kind === 'book').map((x) => x.label)).toEqual(['Philippians']);
      expect(s('ju 3').map((x) => x.label)).toEqual(['Judges 3', 'Jude 3']);
      expect(s('shepher').some((x) => x.kind === 'verse')).toBe(true);
    });
  });

  it('reads, finds, projects and keeps the Apocrypha like any other book', () => {
    expect(search('Tobit 4:15').hits[0]!.text).toMatch(/^Do that to no man which thou hatest/);
    expect(search('Sirach 44:1').hits[0]!.text).toBe('Let us now praise famous men, and our fathers that begat us.');
    expect(search('"praise famous men"').hits.map((h) => `${h.bookName} ${h.chapter}:${h.verse}`)).toEqual(['Ecclesiasticus 44:1']);
    expect(service.run('bible.suggest', { query: 'tob', translation: 'KJV' })[0]).toMatchObject({ kind: 'book', label: 'Tobit', detail: '14 chapters' });
    expect(service.run('bible.suggest', { query: 'ecclesi', translation: 'KJV' }).filter((x) => x.kind === 'book').map((x) => x.label)).toEqual(['Ecclesiastes', 'Ecclesiasticus']);
    expect(service.run('bible.suggest', { query: 'rest of', translation: 'KJV' })[0]).toMatchObject({ label: 'Rest of Esther', detail: '7 chapters' });
    const books = service.run('bible.books', undefined);
    expect(books).toHaveLength(80);
    expect(books.filter((b) => b.testament === 'AP').map((b) => b.bookNumber)).toEqual(Array.from({ length: 14 }, (_, i) => 67 + i));
    const esther = service.run('bible.chapter', { translation: 'KJV', bookNumber: 71, chapter: 10 });
    expect(esther.verses.map((v) => v.verse)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(() => service.run('bible.chapter', { translation: 'KJV', bookNumber: 71, chapter: 1 })).toThrow(/not in the KJV/);
    const reference = { bookNumber: 71, chapterStart: 10, verseStart: 4, chapterEnd: 10, verseEnd: 13 };
    expect(service.run('bible.passages', { translation: 'KJV', references: [reference] })[0]!.label).toBe('Rest of Esther 10');
    service.run('favourites.add', { translation: 'KJV', reference });
    const kept = service.run('favourites.list', undefined).find((f) => f.label === 'Rest of Esther 10')!;
    service.run('favourites.remove', { id: kept.id });
    const p = service.run('presentations.create', { name: 'Apocrypha' });
    expect(service.run('slides.addScripture', { presentationId: p.id, translation: 'KJV', references: [{ bookNumber: 75, chapterStart: 1, verseStart: 1, chapterEnd: 1, verseEnd: 1 }] }).slides[0]!.label).toBe('Song of the Three Holy Children 1:1');
    service.run('presentations.delete', { id: p.id });
  });

  it('returns chapters with their headings', () => {
    const c = service.run('bible.chapter', { translation: 'KJV', bookNumber: 19, chapter: 23 });
    expect(c).toMatchObject({ title: 'A Psalm of David.' });
    expect(c.verses[0]!.text).toBe('The LORD is my shepherd; I shall not want.');
  });

  it('manages presentations and slides', () => {
    const p = service.run('presentations.create', { name: '  Sunday service ' });
    expect(p.name).toBe('Sunday service');
    let full = service.run('slides.addScripture', { presentationId: p.id, translation: 'KJV', references: [john316, { bookNumber: 19, chapterStart: 23, verseStart: 1, chapterEnd: 23, verseEnd: 6 }] });
    expect(full.slides.map((s) => s.label)).toEqual(['John 3:16', 'Psalm 23:1-4', 'Psalm 23:5-6']);
    expect(full.slides[0]).toMatchObject({ slideType: 'scripture', translation: 'KJV', themeId: null, displayConfig: { showReference: true, fontScale: 1 }, position: 0 });
    const ids = full.slides.map((s) => s.id);
    full = service.run('slides.reorder', { presentationId: p.id, slideIds: [ids[2]!, ids[0]!, ids[1]!] });
    expect(full.slides.map((s) => s.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(() => service.run('slides.reorder', { presentationId: p.id, slideIds: [ids[0]!, ids[0]!, ids[1]!] })).toThrow(/changed/);
    service.run('slides.update', { id: ids[0]!, themeId: 'modern-broadcast', displayConfig: { showVerseNumbers: false, fontScale: 1.2 } });
    const copy = service.run('presentations.duplicate', { id: p.id });
    expect(copy).toMatchObject({ name: 'Sunday service (copy)', slideCount: 3 });
    expect(copy.slides[1]).toMatchObject({ themeId: 'modern-broadcast', displayConfig: { showVerseNumbers: false, fontScale: 1.2 } });
    full = service.run('slides.remove', { presentationId: p.id, slideIds: [ids[0]!] });
    expect(full.slides.map((s) => s.position)).toEqual([0, 1]);
    service.run('presentations.rename', { id: p.id, name: 'Evening' });
    service.run('presentations.delete', { id: copy.id });
    expect(service.run('presentations.list', undefined).map((x) => x.name)).toEqual(['Evening']);
    expect(() => service.run('presentations.get', { id: copy.id })).toThrow(/no longer exists/);
    expect(() => service.run('presentations.create', { name: '   ' })).toThrow(/name/i);
  });

  it('records history once per query and keeps projections separate', () => {
    for (const q of ['grace', 'faith', 'Grace']) service.run('history.addSearch', { query: q, mode: 'auto', translation: 'KJV', resultCount: 5 });
    expect(service.run('history.list', { kind: 'search' }).map((h) => h.query)).toEqual(['Grace', 'faith']);
    service.run('history.addProjection', { translation: 'KJV', reference: john316 });
    expect(service.run('history.list', { kind: 'projection' })).toMatchObject([{ query: 'John 3:16', reference: john316 }]);
    service.run('history.clear', { kind: 'search' });
    expect(service.run('history.list', { kind: 'search' })).toEqual([]);
    expect(service.run('history.list', { kind: 'projection' })).toHaveLength(1);
  });

  it('manages favourites and collections', () => {
    const f = service.run('favourites.add', { translation: 'KJV', reference: john316 });
    expect(service.run('favourites.add', { translation: 'KJV', reference: john316 }).id).toBe(f.id);
    const c = service.run('collections.create', { name: 'Comfort' });
    expect(() => service.run('collections.create', { name: 'comfort' })).toThrow(/already exists/);
    service.run('favourites.setCollection', { id: f.id, collectionId: c.id });
    expect(service.run('collections.list', undefined)).toEqual([{ id: c.id, name: 'Comfort', count: 1 }]);
    service.run('collections.delete', { id: c.id });
    expect(service.run('favourites.list', undefined)).toMatchObject([{ id: f.id, collectionId: null }]);
  });

  it('persists settings, history and presentations after reopening', () => {
    service.run('settings.update', { appearance: 'light', shortcuts: { 'output.clear': 'F9' } });
    service.close();
    service = open();
    expect(service.run('settings.get', undefined)).toMatchObject({ appearance: 'light', shortcuts: { 'output.clear': 'F9' }, defaultTranslation: 'KJV' });
    expect(service.run('presentations.list', undefined)).toHaveLength(1);
    expect(service.run('status.get', undefined)).toMatchObject({ fts5: true, journalMode: 'wal', foreignKeys: true, bible: { translations: [{ code: 'KJV', verseCount: 36822 }] } });
  });

  it('backs up and restores, and refuses other files', async () => {
    const backup = join(dir, 'backup.db');
    const files = [{ name: 'our-church.json', content: '{"id":"our-church"}' }];
    await service.backup(backup, files);
    service.run('presentations.create', { name: 'Made after the backup' });
    const { previous, files: restored } = service.restore(backup);
    expect(restored).toEqual(files);
    expect(existsSync(previous)).toBe(true);
    expect(service.run('presentations.list', undefined).map((p) => p.name)).toEqual(['Evening']);
    const junk = join(dir, 'junk.db');
    writeFileSync(junk, 'not a database');
    expect(() => service.restore(junk)).toThrow(/not a Production Studio backup/);
    expect(() => service.restore(join(directory, 'bible.db'))).toThrow(/not a Production Studio backup/);
    expect(service.run('presentations.list', undefined)).toHaveLength(1);
  });
});
