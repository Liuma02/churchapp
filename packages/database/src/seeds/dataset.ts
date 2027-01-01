import { BOOKS, chapterCount, findBooks, firstChapter, firstVerse, getBook, verseCount } from '@studio/scripture-engine';
import { z } from 'zod';

const text = z.string().max(4000);
const int = z.coerce.number().int();
export const translationMetaSchema = z.object({
  code: z.string().regex(/^[A-Z0-9]{2,12}$/, 'must be 2 to 12 capital letters or digits'),
  name: z.string().min(1).max(120),
  language: z.string().min(2).max(20),
  source: z.string().min(1).max(500),
  licence: z.string().min(1).max(500),
  version: z.string().min(1).max(200),
});
export type TranslationMeta = z.infer<typeof translationMetaSchema>;

const nested = z.object({
  translation: translationMetaSchema,
  books: z.array(z.object({
    number: int,
    chapters: z.array(z.object({ chapter: int, title: text.optional(), verses: z.array(z.object({ verse: int, text })) })),
  })),
});
const flat = z.object({
  translation: translationMetaSchema,
  verses: z.array(z.object({ book: z.union([z.number().int(), z.string()]), chapter: int, verse: int, text })),
});

export interface DatasetVerse { bookNumber: number; chapter: number; verse: number; text: string }
export interface Dataset { translation: TranslationMeta; verses: DatasetVerse[]; titles: Array<{ bookNumber: number; chapter: number; title: string }> }

export interface ValidationReport {
  valid: boolean;
  translation: string | null;
  books: number;
  chapters: number;
  verses: number;
  errors: string[];
  /** Errors beyond the first 100 are counted, not listed. */
  errorCount: number;
}

const MAX_LISTED = 100;

/** Reads a dataset in the nested or the flat layout. Throws when the file has neither shape. */
export function readDataset(json: unknown): Dataset {
  const shape = z.object({ books: z.unknown().optional() }).safeParse(json);
  if (shape.success && shape.data.books !== undefined) {
    const data = nested.parse(json);
    return {
      translation: data.translation,
      verses: data.books.flatMap((b) => b.chapters.flatMap((c) => c.verses.map((v) => ({ bookNumber: b.number, chapter: c.chapter, verse: v.verse, text: v.text.trim() })))),
      titles: data.books.flatMap((b) => b.chapters.flatMap((c) => (c.title ? [{ bookNumber: b.number, chapter: c.chapter, title: c.title }] : []))),
    };
  }
  const data = flat.parse(json);
  const cache = new Map<string | number, number>();
  const bookNumber = (book: string | number): number => {
    if (typeof book === 'number') return book;
    let number = cache.get(book);
    if (number === undefined) {
      const found = findBooks(book);
      if (found.length !== 1) throw new Error(`Book name "${book}" is ${found.length ? 'ambiguous' : 'not recognised'}`);
      number = found[0]!.number;
      cache.set(book, number);
    }
    return number;
  };
  return { translation: data.translation, verses: data.verses.map((v) => ({ bookNumber: bookNumber(v.book), chapter: v.chapter, verse: v.verse, text: v.text.trim() })), titles: [] };
}

/**
 * Checks completeness and numbering against the KJV versification, and finds duplicates.
 * The Apocrypha may be left out, but a book of it that is present must be complete.
 */
export function validateDataset(dataset: Dataset): ValidationReport {
  const errors: string[] = [];
  let errorCount = 0;
  const report = (message: string): void => { errorCount += 1; if (errors.length < MAX_LISTED) errors.push(message); };

  const seen = new Set<number>();
  const chapters = new Set<number>();
  const books = new Set<number>();
  const key = (b: number, c: number, v: number): number => b * 1_000_000 + c * 1000 + v;

  for (const { bookNumber: b, chapter: c, verse: v, text: body } of dataset.verses) {
    if (b < 1 || b > BOOKS.length) { report(`Book number ${b} does not exist`); continue; }
    const label = `${getBook(b).name} ${c}:${v}`;
    if (c < firstChapter(b) || c > chapterCount(b)) { report(`${label}: chapter is out of range`); continue; }
    if (v < firstVerse(b, c) || v > verseCount(b, c)) { report(`${label}: verse is out of range`); continue; }
    if (seen.has(key(b, c, v))) { report(`${label}: duplicate verse`); continue; }
    if (!body) report(`${label}: empty text`);
    seen.add(key(b, c, v));
    chapters.add(b * 1000 + c);
    books.add(b);
  }
  for (const { number: b, testament } of BOOKS) {
    if (!books.has(b)) { if (testament !== 'AP') report(`${getBook(b).name}: book is missing`); continue; }
    for (let c = firstChapter(b); c <= chapterCount(b); c += 1) {
      if (!chapters.has(b * 1000 + c)) { report(`${getBook(b).name} ${c}: chapter is missing`); continue; }
      for (let v = firstVerse(b, c); v <= verseCount(b, c); v += 1) if (!seen.has(key(b, c, v))) report(`${getBook(b).name} ${c}:${v}: verse is missing`);
    }
  }
  return { valid: errorCount === 0, translation: dataset.translation.code, books: books.size, chapters: chapters.size, verses: seen.size, errors, errorCount };
}
