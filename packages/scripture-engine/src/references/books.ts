import type { BookMeta, Testament } from '../types';
import { FIRST_VERSES, VERSE_COUNTS } from './versification';

// name | display abbreviation | aliases (besides the full name and the abbreviation)
const ROWS = `
Genesis|Gen|ge gn
Exodus|Exod|ex exo
Leviticus|Lev|le lv
Numbers|Num|nu nm nb
Deuteronomy|Deut|dt de deu
Joshua|Josh|jos jsh
Judges|Judg|jdg jdgs jg
Ruth|Ruth|ru rth rut
1 Samuel|1 Sam|1sa 1s 1sm
2 Samuel|2 Sam|2sa 2s 2sm
1 Kings|1 Kgs|1ki 1k 1kin 1king
2 Kings|2 Kgs|2ki 2k 2kin 2king
1 Chronicles|1 Chr|1ch 1chron 1chronicle
2 Chronicles|2 Chr|2ch 2chron 2chronicle
Ezra|Ezra|ezr
Nehemiah|Neh|ne
Esther|Esth|est es
Job|Job|jb
Psalms|Ps|psalm psa pss psm pslm
Proverbs|Prov|pr prv pro proverb
Ecclesiastes|Eccl|ecc ec eccles qoh
Song of Solomon|Song|songofsongs songs sos ss sng canticles canticle cant
Isaiah|Isa|is
Jeremiah|Jer|je jr
Lamentations|Lam|la
Ezekiel|Ezek|eze ezk
Daniel|Dan|da dn
Hosea|Hos|ho
Joel|Joel|joe jl
Amos|Amos|am amo
Obadiah|Obad|ob oba
Jonah|Jonah|jnh jon
Micah|Mic|mc
Nahum|Nah|na nam
Habakkuk|Hab|hb
Zephaniah|Zeph|zep zp
Haggai|Hag|hg
Zechariah|Zech|zec zc
Malachi|Mal|ml
Matthew|Matt|mt mat
Mark|Mark|mk mrk mar
Luke|Luke|lk luk lu
John|John|jn jhn joh
Acts|Acts|ac act actsoftheapostles
Romans|Rom|ro rm
1 Corinthians|1 Cor|1co 1corinthian
2 Corinthians|2 Cor|2co 2corinthian
Galatians|Gal|ga
Ephesians|Eph|ephes
Philippians|Phil|php pp
Colossians|Col|co
1 Thessalonians|1 Thess|1th 1thes 1thessalonian
2 Thessalonians|2 Thess|2th 2thes 2thessalonian
1 Timothy|1 Tim|1ti 1tm
2 Timothy|2 Tim|2ti 2tm
Titus|Titus|tit ti
Philemon|Phlm|phm pm philem
Hebrews|Heb|he
James|Jas|jm jam
1 Peter|1 Pet|1pe 1pt 1p
2 Peter|2 Pet|2pe 2pt 2p
1 John|1 John|1jn 1jo 1joh 1jhn 1j
2 John|2 John|2jn 2jo 2joh 2jhn 2j
3 John|3 John|3jn 3jo 3joh 3jhn 3j
Jude|Jude|jd
Revelation|Rev|re rv revelations apocalypse
1 Esdras|1 Esd|1es 1esdr
2 Esdras|2 Esd|2es 2esdr
Tobit|Tob|tb
Judith|Jdt|jdth jth
Rest of Esther|Rest Esth|esg addesth additionstoesther esthergreek greekesther
Wisdom of Solomon|Wis|ws wisd wisdom
Ecclesiasticus|Ecclus|sirach sir
Baruch|Bar|br
Song of the Three Holy Children|Sg Three|songofthethree songofthree prayerofazariah azariah prazar
Susanna|Sus|sussana
Bel and the Dragon|Bel|belanddragon
Prayer of Manasses|Pr Man|man prayerofmanasseh prman
1 Maccabees|1 Macc|1mac 1ma 1mc 1maccabee
2 Maccabees|2 Macc|2mac 2ma 2mc 2maccabee`.trim().split('\n');

export const normaliseBookKey = (value: string): string => value.toLowerCase().replace(/[\s.]/g, '');

export const BOOKS: readonly BookMeta[] = ROWS.map((row, index) => {
  const [name = '', abbreviation = '', extra = ''] = row.split('|');
  const testament: Testament = index < 39 ? 'OT' : index < 66 ? 'NT' : 'AP';
  const aliases = [...new Set([normaliseBookKey(name), normaliseBookKey(abbreviation), ...extra.split(' ').filter(Boolean)])];
  return { number: index + 1, name, abbreviation, testament, aliases };
});

const ALIAS_INDEX = new Map<string, BookMeta>();
for (const book of BOOKS) {
  for (const alias of book.aliases) {
    const existing = ALIAS_INDEX.get(alias);
    if (existing) throw new Error(`Alias "${alias}" is claimed by both ${existing.name} and ${book.name}`);
    ALIAS_INDEX.set(alias, book);
  }
}

export function getBook(bookNumber: number): BookMeta {
  const book = BOOKS[bookNumber - 1];
  if (!book) throw new RangeError(`There is no book number ${bookNumber}`);
  return book;
}

/** The number of the last chapter. It is also how many there are, except in the Rest of Esther: see chaptersIn. */
export const chapterCount = (bookNumber: number): number => VERSE_COUNTS[bookNumber]?.length ?? 0;
/** The Rest of Esther continues Esther, so it starts at 10:4. Every other book starts at 1:1. */
export const firstChapter = (bookNumber: number): number => (VERSE_COUNTS[bookNumber]?.findIndex((n) => n > 0) ?? 0) + 1;
export const firstVerse = (bookNumber: number, chapter: number): number => FIRST_VERSES[bookNumber]?.[chapter] ?? 1;
export const chaptersIn = (bookNumber: number): number => chapterCount(bookNumber) - firstChapter(bookNumber) + 1;
/** The number of the last verse in a chapter, or 0 when the book has no such chapter. */
export const verseCount = (bookNumber: number, chapter: number): number => VERSE_COUNTS[bookNumber]?.[chapter - 1] ?? 0;

/**
 * Exact aliases win. Otherwise the text must be the start of a book name; when several
 * books fit, all of them are returned and the caller must ask instead of guessing.
 * "Corinthians" without a number is likewise reported as both numbered books.
 * A short name means an Old or New Testament book whenever one fits; the Apocrypha is tried after them.
 */
export function findBooks(rawName: string): BookMeta[] {
  const key = normaliseBookKey(rawName);
  if (!key) return [];
  const exact = ALIAS_INDEX.get(key);
  if (exact) return [exact];
  for (const books of [BOOKS.filter((b) => b.testament !== 'AP'), BOOKS.filter((b) => b.testament === 'AP')]) {
    const starts = books.filter((book) => normaliseBookKey(book.name).startsWith(key));
    if (starts.length > 0) return starts;
    const numbered = key.length < 2 ? [] : books.filter((book) => /^\d/.test(book.name) && normaliseBookKey(book.name).slice(1).startsWith(key));
    if (numbered.length > 0) return numbered;
  }
  return [];
}

/** True when a passage covers complete chapters of a book that has several. */
export const isWholeChapters = (ref: { bookNumber: number; chapterStart: number; verseStart: number; chapterEnd: number; verseEnd: number }): boolean =>
  chapterCount(ref.bookNumber) > 1 && ref.verseStart === firstVerse(ref.bookNumber, ref.chapterStart) && ref.verseEnd === verseCount(ref.bookNumber, ref.chapterEnd);
