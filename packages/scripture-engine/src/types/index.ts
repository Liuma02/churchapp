/** Old Testament, New Testament or Apocrypha. */
export type Testament = 'OT' | 'NT' | 'AP';

export interface BookMeta {
  number: number;
  name: string;
  abbreviation: string;
  testament: Testament;
  /** Lower-case aliases without spaces or full stops. */
  aliases: readonly string[];
}

/** A contiguous passage inside one book. Verse numbers are always concrete. */
export interface ScriptureReference {
  bookNumber: number;
  bookName: string;
  chapterStart: number;
  verseStart: number;
  chapterEnd: number;
  verseEnd: number;
  /** True when the passage covers complete chapters, so it displays as "Psalms 23". */
  wholeChapters: boolean;
}

export type ReferenceErrorCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'UNKNOWN_BOOK'
  | 'AMBIGUOUS_BOOK'
  | 'AMBIGUOUS_REFERENCE'
  | 'MISSING_CHAPTER'
  | 'MALFORMED'
  | 'CHAPTER_OUT_OF_RANGE'
  | 'VERSE_OUT_OF_RANGE'
  | 'REVERSED_RANGE';

export interface ReferenceError {
  code: ReferenceErrorCode;
  message: string;
  /** The part of the input that caused the error. */
  segment: string;
  /** Unambiguous spellings the operator can choose from. */
  candidates: string[];
}

export type ParseResult =
  | { ok: true; references: ScriptureReference[] }
  | { ok: false; error: ReferenceError };
