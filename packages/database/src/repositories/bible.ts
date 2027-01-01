import {
  BOOKS, buildFtsQuery, chaptersIn, findBooks, formatReference, getBook, isWholeChapters, looksLikeReference, markMatches, modernWordingReference, normaliseBookKey,
  parseReferences, tokenise, unquote, type ScriptureReference, type TextMatch,
} from '@studio/scripture-engine';
import type { Book, Chapter, DbParsedInput, Passage, ReferenceInput, SearchHit, SearchResponse, SlideVerse, Suggestion, Translation } from '@studio/shared';
import { DatabaseError, type Db } from '../connection/open';

const MAX_PASSAGE_VERSES = 500;

export function labelFor(ref: ReferenceInput): string {
  const book = getBook(ref.bookNumber);
  return formatReference({ ...ref, bookName: book.name, wholeChapters: isWholeChapters(ref) });
}

const toInput = (r: ScriptureReference): ReferenceInput => ({ bookNumber: r.bookNumber, chapterStart: r.chapterStart, verseStart: r.verseStart, chapterEnd: r.chapterEnd, verseEnd: r.verseEnd });

export interface BibleRepository {
  books(): Book[];
  translations(): Translation[];
  chapter(input: DbParsedInput<'bible.chapter'>): Chapter;
  passages(input: DbParsedInput<'bible.passages'>): Passage[];
  search(input: DbParsedInput<'bible.search'>): SearchResponse;
  suggest(input: DbParsedInput<'bible.suggest'>, history: readonly string[]): Suggestion[];
}

export function createBibleRepository(db: Db): BibleRepository {
  const selectTranslation = db.prepare('SELECT id FROM translations WHERE code = ?');
  const selectChapter = db.prepare('SELECT chapter, verse, text FROM verses WHERE translation_id = ? AND book_number = ? AND chapter = ? ORDER BY verse');
  const selectTitle = db.prepare('SELECT title FROM chapter_titles WHERE translation_id = ? AND book_number = ? AND chapter = ?');
  const selectPassage = db.prepare(`
    SELECT chapter, verse, text FROM verses
    WHERE translation_id = @t AND book_number = @b AND chapter BETWEEN @c1 AND @c2 AND (chapter, verse) >= (@c1, @v1) AND (chapter, verse) <= (@c2, @v2)
    ORDER BY chapter, verse LIMIT ${MAX_PASSAGE_VERSES + 1}`);
  const COLUMNS = 'v.book_number AS bookNumber, b.name AS bookName, v.chapter, v.verse, v.text';
  const FROM = 'FROM verses_fts f JOIN verses v ON v.id = f.rowid JOIN books b ON b.book_number = v.book_number WHERE verses_fts MATCH @q AND v.translation_id = @t AND (@b IS NULL OR v.book_number = @b)';
  const searchPage = db.prepare(`SELECT ${COLUMNS} ${FROM} ORDER BY bm25(verses_fts, 1.0, 0.5, 0.0, 0.0), v.book_number, v.chapter, v.verse LIMIT @limit OFFSET @offset`);
  const searchCount = db.prepare(`SELECT count(*) AS n FROM verses_fts f JOIN verses v ON v.id = f.rowid WHERE verses_fts MATCH @q AND v.translation_id = @t AND (@b IS NULL OR v.book_number = @b)`);

  let bookCache: Book[] | null = null;
  let translationCache: { version: number; rows: Translation[] } | null = null;

  const translationId = (code: string): number => {
    const row = selectTranslation.get(code) as { id: number } | undefined;
    if (!row) throw new DatabaseError('UNKNOWN_TRANSLATION', `The ${code} translation is not installed.`);
    return row.id;
  };

  const passage = (translation: string, reference: ReferenceInput): Passage => {
    const verses = selectPassage.all({
      t: translationId(translation), b: reference.bookNumber,
      c1: reference.chapterStart, v1: reference.verseStart, c2: reference.chapterEnd, v2: reference.verseEnd,
    }) as SlideVerse[];
    if (verses.length > MAX_PASSAGE_VERSES) throw new DatabaseError('PASSAGE_TOO_LONG', `Choose at most ${MAX_PASSAGE_VERSES} verses at a time.`);
    if (verses.length === 0) throw new DatabaseError('NOT_FOUND', 'That passage does not exist.');
    return { reference, label: labelFor(reference), translation, verses };
  };

  interface TextResult { hits: SearchHit[]; total: number }
  const runText = (query: string, match: TextMatch, input: { translation: string; bookNumber: number | null; limit: number; offset: number }): TextResult => {
    const q = buildFtsQuery(query, match);
    if (!q) return { hits: [], total: 0 };
    const filter = { q, t: translationId(input.translation), b: input.bookNumber };
    const { n: total } = searchCount.get(filter) as { n: number };
    if (total === 0) return { hits: [], total };
    const rows = searchPage.all({ ...filter, limit: input.limit, offset: input.offset }) as Array<Omit<SearchHit, 'marked'>>;
    return { total, hits: rows.map((r) => ({ ...r, marked: markMatches(r.text, query, match) })) };
  };

  return {
    books() {
      bookCache ??= db.prepare('SELECT book_number AS bookNumber, name, abbreviation, testament, chapter_count AS chapterCount FROM books ORDER BY book_number').all() as Book[];
      return bookCache;
    },

    translations() {
      const { v: version } = db.prepare('SELECT coalesce(max(id), 0) AS v FROM dataset_imports').get() as { v: number };
      if (translationCache?.version !== version) {
        translationCache = {
          version,
          rows: db.prepare('SELECT code, name, language, source, licence, version, (SELECT count(*) FROM verses v WHERE v.translation_id = t.id) AS verseCount FROM translations t ORDER BY code').all() as Translation[],
        };
      }
      return translationCache.rows;
    },

    chapter({ translation, bookNumber, chapter }) {
      const t = translationId(translation);
      const verses = selectChapter.all(t, bookNumber, chapter) as SlideVerse[];
      if (verses.length === 0) throw new DatabaseError('NOT_FOUND', `${getBook(bookNumber).name} ${chapter} is not in the ${translation} translation.`);
      const title = selectTitle.get(t, bookNumber, chapter) as { title: string } | undefined;
      return { bookNumber, chapter, title: title?.title ?? null, verses };
    },

    passages: ({ translation, references }) => references.map((r) => passage(translation, r)),

    search(input) {
      const started = performance.now();
      const { text, quoted } = unquote(input.query);
      const base: SearchResponse = { interpretation: 'none', hits: [], total: 0, offset: input.offset, references: [], problem: null, modernWording: null, elapsedMs: 0 };
      const finish = (r: Partial<SearchResponse>): SearchResponse => ({ ...base, ...r, elapsedMs: Math.round((performance.now() - started) * 100) / 100 });
      if (!text) return finish({});

      if (input.mode === 'reference' || (input.mode === 'auto' && !quoted && looksLikeReference(text))) {
        const parsed = parseReferences(text);
        if (parsed.ok) {
          const all: SearchHit[] = [];
          for (const ref of parsed.references) {
            for (const v of passage(input.translation, toInput(ref)).verses) all.push({ bookNumber: ref.bookNumber, bookName: ref.bookName, ...v, marked: v.text });
          }
          return finish({
            interpretation: 'reference', total: all.length, hits: all.slice(input.offset, input.offset + input.limit),
            references: parsed.references.map((r) => ({ label: formatReference(r), reference: toInput(r) })),
          });
        }
        // "love 1" is not a book, so automatic mode treats it as text; every other problem is reported.
        if (input.mode === 'reference' || parsed.error.code !== 'UNKNOWN_BOOK') {
          return finish({ interpretation: 'reference', problem: { message: parsed.error.message, candidates: parsed.error.candidates } });
        }
      }

      const attempts: Array<[SearchResponse['interpretation'], TextMatch]> =
        input.mode === 'phrase' || quoted ? [['phrase', 'phrase']]
        : input.mode === 'any' ? [['any', 'any']]
        : input.mode === 'keyword' ? [['keyword', 'all'], ['prefix', 'prefix']]
        : tokenise(text).length > 1 ? [['phrase', 'phrase'], ['keyword', 'all'], ['prefix', 'prefix']]
        : [['keyword', 'all'], ['prefix', 'prefix']];
      const modernWording = modernWordingReference(text);
      let interpretation: SearchResponse['interpretation'] = 'none';
      for (const [name, match] of attempts) {
        const result = runText(text, match, input);
        interpretation = name;
        if (result.total > 0) return finish({ interpretation, ...result, modernWording });
      }
      return finish({ interpretation, modernWording });
    },

    suggest({ query, translation }, history) {
      const { text, quoted } = unquote(query);
      if (!text) return [];
      const suggestions: Suggestion[] = [];
      if (!quoted && looksLikeReference(text)) {
        const parsed = parseReferences(text);
        if (parsed.ok) {
          return parsed.references.slice(0, 6).map((r) => {
            const first = (selectPassage.get({ t: translationId(translation), b: r.bookNumber, c1: r.chapterStart, v1: r.verseStart, c2: r.chapterStart, v2: r.verseStart }) as SlideVerse | undefined)?.text ?? '';
            const label = formatReference(r);
            return { kind: 'reference', label, detail: first, query: label };
          });
        }
        if (parsed.error.candidates.length > 0) return parsed.error.candidates.slice(0, 8).map((c) => ({ kind: 'reference', label: c, detail: '', query: c }));
        if (parsed.error.code !== 'UNKNOWN_BOOK') return [];
      }
      if (!quoted && /^[1-3]?\s*[a-z][a-z .]*$/i.test(text)) {
        // "ecclesi" means Ecclesiastes, but Ecclesiasticus is offered below it.
        const key = normaliseBookKey(text);
        const also = key.length < 3 ? [] : BOOKS.filter((b) => b.testament === 'AP' && normaliseBookKey(b.name).startsWith(key));
        for (const b of [...new Set([...findBooks(text), ...also])].slice(0, 5)) suggestions.push({ kind: 'book', label: b.name, detail: `${chaptersIn(b.number)} ${chaptersIn(b.number) === 1 ? 'chapter' : 'chapters'}`, query: `${b.name} ` });
      }
      const lower = text.toLowerCase();
      for (const past of history.filter((h) => h.toLowerCase().startsWith(lower) && h.toLowerCase() !== lower).slice(0, 3)) suggestions.push({ kind: 'history', label: past, detail: 'Recent search', query: past });
      if (text.length >= 3) {
        const page = { translation, bookNumber: null, limit: 5, offset: 0 };
        for (const h of runText(text, 'prefix', page).hits) suggestions.push({ kind: 'verse', label: `${h.bookName} ${h.chapter}:${h.verse}`, detail: h.text, query: `${h.bookName} ${h.chapter}:${h.verse}` });
      }
      return suggestions.slice(0, 9);
    },
  };
}

