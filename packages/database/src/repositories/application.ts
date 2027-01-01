import {
  LIMITS, displayConfigSchema, paginateVerses, referenceForVerses, settingsSchema, slideVerseSchema,
  type Collection, type DbParsedInput, type Favourite, type HistoryEntry, type Passage, type Presentation,
  type PresentationSummary, type ReferenceInput, type SearchMode, type Settings, type SettingsPatch, type Slide,
} from '@studio/shared';
import { z } from 'zod';
import { DatabaseError, type Db } from '../connection/open';
import { labelFor } from './bible';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const HISTORY_KEPT = 200;
const versesSchema = z.array(slideVerseSchema);

interface ReferenceRow { translation_code: string; book_number: number; chapter_start: number; verse_start: number; chapter_end: number; verse_end: number }
const toReference = (r: ReferenceRow): ReferenceInput => ({ bookNumber: r.book_number, chapterStart: r.chapter_start, verseStart: r.verse_start, chapterEnd: r.chapter_end, verseEnd: r.verse_end });
const plainText = (p: Pick<Passage, 'verses'>): string => p.verses.map((v) => v.text).join(' ');
const notFound = (what: string): never => { throw new DatabaseError('NOT_FOUND', `That ${what} no longer exists.`); };

export function createPresentationRepository(db: Db) {
  const SUMMARY = `SELECT p.id, p.name, p.theme_id AS themeId, p.created_at AS createdAt, p.updated_at AS updatedAt,
    (SELECT count(*) FROM presentation_slides s WHERE s.presentation_id = p.id) AS slideCount FROM presentations p`;
  const selectOne = db.prepare(`${SUMMARY} WHERE p.id = ?`);
  const selectAll = db.prepare(`${SUMMARY} ORDER BY p.updated_at DESC, p.id DESC LIMIT 1000`);
  const selectSlides = db.prepare('SELECT * FROM presentation_slides WHERE presentation_id = ? ORDER BY position, id');
  const touch = db.prepare(`UPDATE presentations SET updated_at = ${NOW} WHERE id = ?`);
  const insertSlide = db.prepare(`
    INSERT INTO presentation_slides (presentation_id, position, translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text, verses_json)
    VALUES (@presentationId, @position, @translation, @bookNumber, @chapterStart, @verseStart, @chapterEnd, @verseEnd, @label, @text, @verses)`);
  const setPosition = db.prepare('UPDATE presentation_slides SET position = ? WHERE id = ? AND presentation_id = ?');

  type SlideRow = ReferenceRow & { id: number; position: number; slide_type: 'scripture'; reference: string; text: string; verses_json: string; theme_id: string | null; display_config: string };
  const toSlide = (r: SlideRow): Slide => ({
    id: r.id, position: r.position, slideType: r.slide_type, label: r.reference, reference: toReference(r), translation: r.translation_code,
    text: r.text, verses: versesSchema.parse(JSON.parse(r.verses_json)), themeId: r.theme_id, displayConfig: displayConfigSchema.parse(JSON.parse(r.display_config)),
  });
  const summary = (id: number): PresentationSummary => (selectOne.get(id) as PresentationSummary | undefined) ?? notFound('presentation');
  const get = (id: number): Presentation => ({ ...summary(id), slides: (selectSlides.all(id) as SlideRow[]).map(toSlide) });
  const renumber = (presentationId: number, ids: readonly number[]): void => ids.forEach((id, i) => setPosition.run(i, id, presentationId));

  return {
    list: () => selectAll.all() as PresentationSummary[],
    get,
    create(name: string): Presentation {
      return get(Number(db.prepare('INSERT INTO presentations (name) VALUES (?)').run(name).lastInsertRowid));
    },
    rename(id: number, name: string): PresentationSummary {
      if (db.prepare(`UPDATE presentations SET name = ?, updated_at = ${NOW} WHERE id = ?`).run(name, id).changes === 0) notFound('presentation');
      return summary(id);
    },
    duplicate: db.transaction((id: number): Presentation => {
      const original = summary(id);
      const copy = Number(db.prepare('INSERT INTO presentations (name, theme_id) VALUES (?, ?)').run(`${original.name.slice(0, 112)} (copy)`, original.themeId).lastInsertRowid);
      const columns = 'position, slide_type, translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text, verses_json, theme_id, display_config';
      db.prepare(`INSERT INTO presentation_slides (presentation_id, ${columns}) SELECT ?, ${columns} FROM presentation_slides WHERE presentation_id = ? ORDER BY position`).run(copy, id);
      return get(copy);
    }),
    remove(id: number): void {
      if (db.prepare('DELETE FROM presentations WHERE id = ?').run(id).changes === 0) notFound('presentation');
    },
    setTheme(id: number, themeId: string | null): Presentation {
      if (db.prepare(`UPDATE presentations SET theme_id = ?, updated_at = ${NOW} WHERE id = ?`).run(themeId, id).changes === 0) notFound('presentation');
      return get(id);
    },
    /** Long passages become several slides, split between verses. */
    addPassages: db.transaction((presentationId: number, passages: readonly Passage[]): Presentation => {
      let position = summary(presentationId).slideCount;
      for (const passage of passages) {
        for (const verses of paginateVerses(passage.verses)) {
          if (position >= LIMITS.slidesPerPresentation) throw new DatabaseError('TOO_MANY_SLIDES', `A presentation can hold ${LIMITS.slidesPerPresentation} slides.`);
          const reference = referenceForVerses(passage.reference.bookNumber, verses);
          insertSlide.run({ presentationId, position, translation: passage.translation, ...reference, label: labelFor(reference), text: plainText({ verses }), verses: JSON.stringify(verses) });
          position += 1;
        }
      }
      touch.run(presentationId);
      return get(presentationId);
    }),
    updateSlide: db.transaction((input: DbParsedInput<'slides.update'>): Presentation => {
      const row = db.prepare('SELECT presentation_id AS p FROM presentation_slides WHERE id = ?').get(input.id) as { p: number } | undefined;
      if (!row) return notFound('slide');
      if (input.themeId !== undefined) db.prepare(`UPDATE presentation_slides SET theme_id = ?, updated_at = ${NOW} WHERE id = ?`).run(input.themeId, input.id);
      if (input.displayConfig) db.prepare(`UPDATE presentation_slides SET display_config = ?, updated_at = ${NOW} WHERE id = ?`).run(JSON.stringify(input.displayConfig), input.id);
      touch.run(row.p);
      return get(row.p);
    }),
    reorder: db.transaction((presentationId: number, slideIds: readonly number[]): Presentation => {
      const current = get(presentationId).slides.map((s) => s.id);
      const wanted = new Set(slideIds);
      if (slideIds.length !== current.length || wanted.size !== current.length || current.some((id) => !wanted.has(id))) {
        throw new DatabaseError('STALE_ORDER', 'The slides changed while they were being moved. Try again.');
      }
      renumber(presentationId, slideIds);
      touch.run(presentationId);
      return get(presentationId);
    }),
    removeSlides: db.transaction((presentationId: number, slideIds: readonly number[]): Presentation => {
      summary(presentationId);
      const remove = db.prepare('DELETE FROM presentation_slides WHERE id = ? AND presentation_id = ?');
      for (const id of slideIds) remove.run(id, presentationId);
      renumber(presentationId, (selectSlides.all(presentationId) as SlideRow[]).map((s) => s.id));
      touch.run(presentationId);
      return get(presentationId);
    }),
  };
}

export function createLibraryRepository(db: Db) {
  type HistoryRow = { id: number; kind: 'search' | 'projection'; query: string; mode: SearchMode | null; translation_code: string; reference_json: string | null; result_count: number | null; created_at: string };
  type FavouriteRow = ReferenceRow & { id: number; reference: string; text: string; collection_id: number | null; created_at: string };
  const insertHistory = db.prepare('INSERT INTO scripture_history (kind, query, mode, translation_code, reference_json, result_count) VALUES (?, ?, ?, ?, ?, ?)');
  const forget = db.prepare('DELETE FROM scripture_history WHERE kind = ? AND query = ? COLLATE NOCASE AND translation_code = ?');
  const trim = db.prepare('DELETE FROM scripture_history WHERE kind = @kind AND id <= (SELECT id FROM scripture_history WHERE kind = @kind ORDER BY id DESC LIMIT 1 OFFSET @kept)');
  /** A repeated entry moves to the top instead of appearing twice. */
  const record = db.transaction((kind: 'search' | 'projection', query: string, mode: SearchMode | null, translation: string, reference: ReferenceInput | null, count: number | null) => {
    forget.run(kind, query, translation);
    insertHistory.run(kind, query, mode, translation, reference ? JSON.stringify(reference) : null, count);
    trim.run({ kind, kept: HISTORY_KEPT });
  });
  const toFavourite = (r: FavouriteRow): Favourite => ({ id: r.id, label: r.reference, translation: r.translation_code, reference: toReference(r), text: r.text, collectionId: r.collection_id, createdAt: r.created_at });

  return {
    history(kind: 'search' | 'projection', limit: number): HistoryEntry[] {
      return (db.prepare('SELECT * FROM scripture_history WHERE kind = ? ORDER BY id DESC LIMIT ?').all(kind, limit) as HistoryRow[]).map((r) => ({
        id: r.id, kind: r.kind, query: r.query, mode: r.mode, translation: r.translation_code,
        reference: r.reference_json ? (JSON.parse(r.reference_json) as ReferenceInput) : null, resultCount: r.result_count, createdAt: r.created_at,
      }));
    },
    addSearch(input: DbParsedInput<'history.addSearch'>): void { record('search', input.query, input.mode, input.translation, null, input.resultCount); },
    addProjection(input: DbParsedInput<'history.addProjection'>): void { record('projection', labelFor(input.reference), null, input.translation, input.reference, null); },
    clearHistory(kind: 'search' | 'projection'): void { db.prepare('DELETE FROM scripture_history WHERE kind = ?').run(kind); },

    favourites: (): Favourite[] => (db.prepare('SELECT * FROM favourite_scriptures ORDER BY id DESC LIMIT 1000').all() as FavouriteRow[]).map(toFavourite),
    addFavourite(p: Passage): Favourite {
      return toFavourite(db.prepare(`
        INSERT INTO favourite_scriptures (translation_code, book_number, chapter_start, verse_start, chapter_end, verse_end, reference, text)
        VALUES (@translation, @bookNumber, @chapterStart, @verseStart, @chapterEnd, @verseEnd, @label, @text)
        ON CONFLICT DO UPDATE SET text = excluded.text, updated_at = ${NOW} RETURNING *`)
        .get({ translation: p.translation, ...p.reference, label: p.label, text: plainText(p) }) as FavouriteRow);
    },
    removeFavourite(id: number): void { db.prepare('DELETE FROM favourite_scriptures WHERE id = ?').run(id); },
    setFavouriteCollection(id: number, collectionId: number | null): void {
      if (db.prepare(`UPDATE favourite_scriptures SET collection_id = ?, updated_at = ${NOW} WHERE id = ?`).run(collectionId, id).changes === 0) notFound('favourite');
    },

    collections: (): Collection[] => db.prepare('SELECT c.id, c.name, (SELECT count(*) FROM favourite_scriptures f WHERE f.collection_id = c.id) AS count FROM bible_collections c ORDER BY c.name COLLATE NOCASE').all() as Collection[],
    createCollection(name: string): Collection {
      return { id: Number(uniqueName(() => db.prepare('INSERT INTO bible_collections (name) VALUES (?)').run(name)).lastInsertRowid), name, count: 0 };
    },
    renameCollection(id: number, name: string): void {
      if (uniqueName(() => db.prepare(`UPDATE bible_collections SET name = ?, updated_at = ${NOW} WHERE id = ?`).run(name, id)).changes === 0) notFound('collection');
    },
    deleteCollection(id: number): void { db.prepare('DELETE FROM bible_collections WHERE id = ?').run(id); },
  };
}

function uniqueName<T>(run: () => T): T {
  try { return run(); } catch (error) {
    if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') throw new DatabaseError('NAME_TAKEN', 'A collection with that name already exists.');
    throw error;
  }
}

export function createSettingsRepository(db: Db) {
  const upsert = db.prepare(`INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = ${NOW}`);
  const get = (): Settings => {
    const stored: Record<string, unknown> = {};
    for (const row of db.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>) {
      // One unreadable value falls back to its default without losing the others.
      const field = (settingsSchema.shape as Record<string, z.ZodType>)[row.key];
      const parsed = field?.safeParse(JSON.parse(row.value));
      if (parsed?.success) stored[row.key] = parsed.data;
    }
    return settingsSchema.parse(stored);
  };
  return {
    get,
    update: db.transaction((patch: SettingsPatch): Settings => {
      for (const [key, value] of Object.entries(patch)) if (value !== undefined) upsert.run(key, JSON.stringify(value));
      return get();
    }),
  };
}
