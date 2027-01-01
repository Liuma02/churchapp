import { chapterCount, findBooks, firstChapter, firstVerse, verseCount } from '../references/books';
import type { BookMeta, ParseResult, ReferenceError, ReferenceErrorCode, ScriptureReference } from '../types';

const MAX_INPUT = 300;
const MAX_REFERENCES = 50;

class ReferenceFailure extends Error {
  constructor(readonly detail: ReferenceError) {
    super(detail.message);
  }
}

function fail(code: ReferenceErrorCode, segment: string, message: string, candidates: string[] = []): never {
  throw new ReferenceFailure({ code, segment, message, candidates });
}

const ORDINALS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:1st|first|i)\s+(?=[a-z])/i, '1 '],
  [/^(?:2nd|second|ii)\s+(?=[a-z])/i, '2 '],
  [/^(?:3rd|third|iii)\s+(?=[a-z])/i, '3 '],
];

const BOOK = /^((?:[1-3]\s*)?[a-z][a-z.]*(?:\s+[a-z][a-z.]*)*)\s*(.*)$/i;
// Between chapter and verse: "3:16", "3.16", "3v16", "3 verse 16" or simply "3 16".
const SEP = String.raw`(?:\s*[:.]\s*|\s*v(?:v|erses?)?\.?\s*|\s+)`;
const N = String.raw`(\d{1,4})`;
const CHAPTER = new RegExp(`^${N}$`);
const CHAPTER_RANGE = new RegExp(`^${N}\\s*-\\s*${N}$`);
const VERSE = new RegExp(`^${N}${SEP}${N}$`, 'i');
const VERSE_RANGE = new RegExp(`^${N}${SEP}${N}\\s*-\\s*${N}$`, 'i');
const CROSS_CHAPTER = new RegExp(`^${N}${SEP}${N}\\s*-\\s*${N}\\s*[:.]\\s*${N}$`, 'i');

interface Context {
  book: BookMeta;
  chapter: number;
  hadVerse: boolean;
}

function build(book: BookMeta, c1: number, v1: number | null, c2: number, v2: number | null, segment: string): ScriptureReference {
  const chapters = chapterCount(book.number);
  const opening = firstChapter(book.number);
  for (const c of [c1, c2]) {
    if (c < opening || c > chapters) {
      const has = opening > 1 ? `chapters ${opening} to ${chapters}` : `${chapters} ${chapters === 1 ? 'chapter' : 'chapters'}`;
      fail('CHAPTER_OUT_OF_RANGE', segment, `${book.name} has ${has}; chapter ${c} does not exist.`);
    }
  }
  const verseStart = v1 ?? firstVerse(book.number, c1);
  const verseEnd = v2 ?? verseCount(book.number, c2);
  for (const [c, v] of [[c1, verseStart], [c2, verseEnd]] as const) {
    const verses = verseCount(book.number, c);
    const first = firstVerse(book.number, c);
    if (v < first || v > verses) {
      fail('VERSE_OUT_OF_RANGE', segment, `${book.name} ${c} has ${first > 1 ? `verses ${first} to ${verses}` : `${verses} verses`}; verse ${v} does not exist.`);
    }
  }
  if (c2 < c1 || (c2 === c1 && verseEnd < verseStart)) {
    fail('REVERSED_RANGE', segment, `The range in "${segment}" ends before it starts.`);
  }
  return {
    bookNumber: book.number, bookName: book.name,
    chapterStart: c1, verseStart, chapterEnd: c2, verseEnd,
    wholeChapters: v1 === null && v2 === null,
  };
}

function parseNumbers(book: BookMeta, numbers: string, segment: string): ScriptureReference {
  const single = chapterCount(book.number) === 1;
  let m: RegExpExecArray | null;

  if ((m = CHAPTER.exec(numbers))) {
    const n = Number(m[1]);
    if (single) {
      // "Jude 5" can only be verse 5, but "Jude 1" is either the chapter or its first verse.
      if (n === 1) {
        fail('AMBIGUOUS_REFERENCE', segment, `"${segment}" could mean the whole of ${book.name} or only verse 1.`,
          [`${book.name} 1:1-${verseCount(book.number, 1)}`, `${book.name} 1:1`]);
      }
      return build(book, 1, n, 1, n, segment);
    }
    return build(book, n, null, n, null, segment);
  }
  if ((m = CHAPTER_RANGE.exec(numbers))) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return single ? build(book, 1, a, 1, b, segment) : build(book, a, null, b, null, segment);
  }
  if ((m = VERSE.exec(numbers))) return build(book, Number(m[1]), Number(m[2]), Number(m[1]), Number(m[2]), segment);
  if ((m = VERSE_RANGE.exec(numbers))) return build(book, Number(m[1]), Number(m[2]), Number(m[1]), Number(m[3]), segment);
  if ((m = CROSS_CHAPTER.exec(numbers))) return build(book, Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), segment);
  return fail('MALFORMED', segment, `"${segment}" is not a complete reference. Try a form such as John 3:16 or Genesis 1:1-3.`);
}

function resolveBook(rawBook: string, numbers: string, segment: string): BookMeta {
  const books = findBooks(rawBook);
  if (books.length === 0) fail('UNKNOWN_BOOK', segment, `"${rawBook}" is not a book of the Bible.`);
  if (books.length > 1) {
    fail('AMBIGUOUS_BOOK', segment, `"${rawBook}" matches ${books.length} books. Choose one.`,
      books.map((b) => `${b.name}${numbers ? ` ${numbers}` : ''}`));
  }
  return books[0]!;
}

function normalise(input: string): string {
  return input.normalize('NFKC').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim()
    .replace(/\bbel (?:and|&) (?:the )?dragon\b/gi, 'Bel'); // the "and" in this name does not join two references
}

/** Splits on ; and , and on "and"/"&" when another reference follows. */
function split(text: string): Array<{ text: string; joiner: string }> {
  const parts = text.split(/\s*([;,])\s*|\s+(?:and|&)\s+(?=(?:[1-3]\s*)?[a-z][a-z. ]*\d)/i);
  const segments: Array<{ text: string; joiner: string }> = [];
  for (let i = 0; i < parts.length; i += 2) {
    const value = (parts[i] ?? '').trim();
    if (value) segments.push({ text: value, joiner: i === 0 ? '' : (parts[i - 1] ?? 'and') });
  }
  return segments;
}

/** Parses one or more references. Ambiguous or impossible input is reported, never guessed at. */
export function parseReferences(input: string): ParseResult {
  try {
    const text = normalise(input);
    if (!text) fail('EMPTY', '', 'Type a reference such as John 3:16.');
    if (text.length > MAX_INPUT) fail('TOO_LONG', text.slice(0, 40), `References are limited to ${MAX_INPUT} characters.`);
    const segments = split(text);
    if (segments.length === 0) fail('EMPTY', text, 'Type a reference such as John 3:16.');
    if (segments.length > MAX_REFERENCES) fail('TOO_LONG', text.slice(0, 40), `Enter at most ${MAX_REFERENCES} references at once.`);

    const references: ScriptureReference[] = [];
    let context: Context | null = null;

    for (const { text: segment, joiner } of segments) {
      let reference: ScriptureReference;
      if (context && /^\d/.test(segment) && !/^[1-3]\s*[a-z]{2}/i.test(segment)) {
        // A continuation: "John 3:16, 18" stays in the chapter, "John 3:16; 4:1" stays in the book.
        const bare = /^\d+(?:\s*-\s*\d+)?$/.test(segment);
        const numbers: string = bare && context.hadVerse && joiner !== ';' ? `${context.chapter}:${segment}` : segment;
        reference = parseNumbers(context.book, numbers, segment);
      } else {
        let body = segment;
        for (const [pattern, digit] of ORDINALS) body = body.replace(pattern, digit);
        const m = BOOK.exec(body.replace(/\s+(?:chapters?|ch)\.?\s*(?=\d)/i, ' '));
        if (!m) fail('MALFORMED', segment, `"${segment}" does not start with a book name.`);
        const rawBook = m[1]!.trim();
        const numbers = m[2]!.trim();
        const book = resolveBook(rawBook, numbers, segment);
        if (!numbers) fail('MISSING_CHAPTER', segment, `Add a chapter, for example ${book.name} ${firstChapter(book.number)}.`);
        reference = parseNumbers(book, numbers, segment);
      }
      references.push(reference);
      context = { book: findBooks(reference.bookName)[0]!, chapter: reference.chapterEnd, hadVerse: !reference.wholeChapters };
    }
    return { ok: true, references };
  } catch (error) {
    if (error instanceof ReferenceFailure) return { ok: false, error: error.detail };
    throw error;
  }
}

/** True when text is clearly meant as a reference (book-like words followed by a number). */
export function looksLikeReference(input: string): boolean {
  return /^\s*(?:(?:[1-3]|1st|2nd|3rd|first|second|third|i{1,3})\s*)?[a-z][a-z. ]*\d/i.test(normalise(input));
}

