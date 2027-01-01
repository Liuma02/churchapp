import { BOOKS, chapterCount, chaptersIn, findBooks, firstChapter, firstVerse, formatReference, isWholeChapters, looksLikeReference, parseReferences, verseCount } from '@studio/scripture-engine';
import { describe, expect, it } from 'vitest';

const parse = (input: string): string[] => {
  const result = parseReferences(input);
  if (!result.ok) throw new Error(`${input}: ${result.error.code} ${result.error.message}`);
  return result.references.map(formatReference);
};
const failure = (input: string) => {
  const result = parseReferences(input);
  if (result.ok) throw new Error(`${input} unexpectedly parsed as ${result.references.map(formatReference).join('; ')}`);
  return result.error;
};

describe('examples from the specification', () => {
  it.each([
    ['John 3:16', 'John 3:16'],
    ['Jn 3:16', 'John 3:16'],
    ['jn 3 16', 'John 3:16'],
    ['Genesis 1:1-3', 'Genesis 1:1-3'],
    ['Gen 1:1-3', 'Genesis 1:1-3'],
    ['Psalm 23', 'Psalm 23'],
    ['Ps 23', 'Psalm 23'],
    ['1 Corinthians 13:4', '1 Corinthians 13:4'],
    ['2 Timothy 3:16', '2 Timothy 3:16'],
    ['Matthew 5:3-12', 'Matthew 5:3-12'],
  ])('%s', (input, expected) => expect(parse(input)).toEqual([expected]));
});

describe('every book', () => {
  const verses = (books: readonly (typeof BOOKS)[number][]) => books.reduce((n, b) => n + Array.from({ length: chaptersIn(b.number) }, (_, i) => firstChapter(b.number) + i)
    .reduce((m, c) => m + verseCount(b.number, c) - firstVerse(b.number, c) + 1, 0), 0);
  it('has the canonical shape, and the Apocrypha after it', () => {
    const [canon, apocrypha] = [BOOKS.slice(0, 66), BOOKS.slice(66)];
    expect(canon.some((b) => b.testament === 'AP')).toBe(false);
    expect(apocrypha.map((b) => b.name)).toEqual(['1 Esdras', '2 Esdras', 'Tobit', 'Judith', 'Rest of Esther', 'Wisdom of Solomon', 'Ecclesiasticus', 'Baruch', 'Song of the Three Holy Children',
      'Susanna', 'Bel and the Dragon', 'Prayer of Manasses', '1 Maccabees', '2 Maccabees']);
    expect(apocrypha.every((b) => b.testament === 'AP')).toBe(true);
    expect(BOOKS.filter((b) => b.testament === 'OT')).toHaveLength(39);
    expect(canon.reduce((n, b) => n + chaptersIn(b.number), 0)).toBe(1189);
    expect(verses(canon)).toBe(31102);
    expect(apocrypha.reduce((n, b) => n + chaptersIn(b.number), 0)).toBe(173);
    expect(verses(apocrypha)).toBe(5720);
  });

  for (const book of BOOKS) {
    it(`${book.name}: full name, abbreviation, every alias, any case`, () => {
      const chapter = chapterCount(book.number);
      const verse = verseCount(book.number, chapter);
      for (const spelling of [book.name, book.name.toUpperCase(), book.abbreviation, `${book.abbreviation}.`, ...book.aliases]) {
        const result = parseReferences(`${spelling} ${chapter}:${verse}`);
        expect(result, spelling).toMatchObject({ ok: true, references: [{ bookNumber: book.number, chapterStart: chapter, verseStart: verse, verseEnd: verse }] });
      }
      // One past the last verse and chapter must be refused.
      expect(failure(`${book.name} ${chapter}:${verse + 1}`).code).toBe('VERSE_OUT_OF_RANGE');
      expect(failure(`${book.name} ${chapter + 1}:1`).code).toBe('CHAPTER_OUT_OF_RANGE');
    });
  }
  it('formats to text that parses back to the same passage', () => {
    for (const book of BOOKS) {
      const last = chapterCount(book.number);
      const c = firstChapter(book.number);
      const v = firstVerse(book.number, c);
      const inputs = [`${book.name} ${c}:${v}`, `${book.name} ${c}:${v}-${v + 1}`, ...(last > 1 ? [`${book.name} ${last}`, `${book.name} ${c}-${c + 1}`, `${book.name} ${c}:${v + 1}-${c + 1}:1`] : [])];
      for (const input of inputs) {
        const first = parse(input);
        expect(parse(first[0]!)).toEqual(first);
      }
    }
  });
});

describe('flexible input', () => {
  it.each([
    ['  john   3 : 16 ', 'John 3:16'], ['JOHN 3.16', 'John 3:16'], ['John3:16', 'John 3:16'], ['John 3v16', 'John 3:16'],
    ['John chapter 3 verse 16', 'John 3:16'], ['John 3:16–18', 'John 3:16-18'], ['John 3 16-18', 'John 3:16-18'],
    ['1Cor 13:4', '1 Corinthians 13:4'], ['I Corinthians 13:4', '1 Corinthians 13:4'], ['First Corinthians 13:4', '1 Corinthians 13:4'],
    ['2nd Tim 3:16', '2 Timothy 3:16'], ['III John 1:4', '3 John 1:4'], ['1 jn 4 8', '1 John 4:8'],
    ['Song of Songs 2:1', 'Song of Solomon 2:1'], ['Genesis 1:31-2:3', 'Genesis 1:31-2:3'], ['Psalms 23-24', 'Psalms 23-24'],
    ['Jude 5', 'Jude 1:5'], ['Philemon 4-6', 'Philemon 1:4-6'], ['Isaiah 40:31', 'Isaiah 40:31'], ['Revel 22:21', 'Revelation 22:21'],
  ])('%s', (input, expected) => expect(parse(input)).toEqual([expected]));
});

describe('multiple references', () => {
  it.each([
    ['John 3:16; Romans 8:28', ['John 3:16', 'Romans 8:28']],
    ['John 3:16, 18, 20-21', ['John 3:16', 'John 3:18', 'John 3:20-21']],
    ['John 3:16; 4:1', ['John 3:16', 'John 4:1']],
    ['John 3:16; 4', ['John 3:16', 'John 4']],
    ['Psalm 23, 24', ['Psalm 23', 'Psalm 24']],
    ['John 3:16, 1 John 4:8', ['John 3:16', '1 John 4:8']],
    ['John 3:16 and Romans 8:28', ['John 3:16', 'Romans 8:28']],
  ])('%s', (input, expected) => expect(parse(input)).toEqual(expected));
});

describe('refuses rather than guesses', () => {
  it.each([
    ['', 'EMPTY'], ['   ', 'EMPTY'], ['; ,', 'EMPTY'], ['Hezekiah 3:16', 'UNKNOWN_BOOK'], ['3:16', 'MALFORMED'], ['John', 'MISSING_CHAPTER'],
    ['John 3:', 'MALFORMED'], ['John 3:16-', 'MALFORMED'], ['John 3:16:2', 'MALFORMED'], ['John 0', 'CHAPTER_OUT_OF_RANGE'], ['John 3:0', 'VERSE_OUT_OF_RANGE'],
    ['John 22', 'CHAPTER_OUT_OF_RANGE'], ['John 3:37', 'VERSE_OUT_OF_RANGE'], ['John 3:16-99', 'VERSE_OUT_OF_RANGE'], ['John 3:18-16', 'REVERSED_RANGE'],
    ['Psalm 151', 'CHAPTER_OUT_OF_RANGE'], ['Genesis 2:1-1:3', 'REVERSED_RANGE'], ['John 3:16; Nowhere 2', 'UNKNOWN_BOOK'], ['x'.repeat(400), 'TOO_LONG'],
  ])('%j gives %s', (input, code) => {
    const error = failure(input);
    expect(error.code).toBe(code);
    expect(error.message.length).toBeGreaterThan(5);
  });

  it('lists the candidates for an ambiguous abbreviation', () => {
    expect(failure('Ju 3')).toMatchObject({ code: 'AMBIGUOUS_BOOK', candidates: ['Judges 3', 'Jude 3'] });
    expect(failure('Jo 3:1').candidates).toEqual(['Joshua 3:1', 'Job 3:1', 'Joel 3:1', 'Jonah 3:1', 'John 3:1']);
    expect(failure('Corinthians 13:4').candidates).toEqual(['1 Corinthians 13:4', '2 Corinthians 13:4']);
  });
  it('asks whether "Jude 1" is the chapter or the verse, with choices that both parse', () => {
    const error = failure('Jude 1');
    expect(error.code).toBe('AMBIGUOUS_REFERENCE');
    expect(error.candidates.flatMap(parse)).toEqual(['Jude 1:1-25', 'Jude 1:1']);
  });
  it('treats bare John as the gospel, never an epistle', () => expect(findBooks('John').map((b) => b.name)).toEqual(['John']));
});

it('recognises reference-shaped text', () => {
  for (const yes of ['John 3', 'jn 3 16', '1 cor 13', 'First John 4:8']) expect(looksLikeReference(yes), yes).toBe(true);
  for (const no of ['faith without works', 'John', 'the Lord is my shepherd', '']) expect(looksLikeReference(no), no).toBe(false);
});

describe('the Apocrypha', () => {
  it.each([
    ['Tobit 4:7', 'Tobit 4:7'], ['tob 4 7', 'Tobit 4:7'], ['1 Macc 2:50', '1 Maccabees 2:50'], ['II Maccabees 12:44', '2 Maccabees 12:44'], ['Second Esdras 7:28', '2 Esdras 7:28'],
    ['Ecclesiasticus 44:1', 'Ecclesiasticus 44:1'], ['Sirach 44:1', 'Ecclesiasticus 44:1'], ['Ecclus 44:1', 'Ecclesiasticus 44:1'], ['Ecclesiastes 3:1', 'Ecclesiastes 3:1'], ['Eccl 3:1', 'Ecclesiastes 3:1'], ['Wisdom 3:1-3', 'Wisdom of Solomon 3:1-3'], ['Bel and the Dragon 5', 'Bel and the Dragon 1:5'], ['Bel & the Dragon 1:5; Tobit 1:1', 'Bel and the Dragon 1:5|Tobit 1:1'],
    ['Susanna 1:42 and Baruch 3:9', 'Susanna 1:42|Baruch 3:9'], ['Prayer of Manasseh 1:1', 'Prayer of Manasses 1:1'], ['Prayer of Azariah 1:3', 'Song of the Three Holy Children 1:3'],
    ['Rest of Esther 10', 'Rest of Esther 10'], ['Rest of Esther 10-11', 'Rest of Esther 10-11'], ['Greek Esther 16:24', 'Rest of Esther 16:24'],
  ])('%s', (input, expected) => expect(parse(input).join('|')).toBe(expected));
  it('starts the Rest of Esther at 10:4', () => {
    expect(parseReferences('Rest of Esther 10')).toMatchObject({ ok: true, references: [{ bookNumber: 71, chapterStart: 10, verseStart: 4, verseEnd: 13 }] });
    expect(failure('Rest of Esther 3')).toMatchObject({ code: 'CHAPTER_OUT_OF_RANGE', message: 'Rest of Esther has chapters 10 to 16; chapter 3 does not exist.' });
    expect(failure('Rest of Esther 10:2')).toMatchObject({ code: 'VERSE_OUT_OF_RANGE', message: 'Rest of Esther 10 has verses 4 to 13; verse 2 does not exist.' });
    expect(failure('Rest of Esther').message).toContain('Rest of Esther 10');
    expect(isWholeChapters({ bookNumber: 71, chapterStart: 10, verseStart: 4, chapterEnd: 10, verseEnd: 13 })).toBe(true);
  });
  it('never changes what a short name meant before', () => {
    const canon = BOOKS.slice(0, 66);
    const plain = (s: string) => s.toLowerCase().replace(/[\s.]/g, '');
    for (const book of canon) {
      const name = plain(book.name);
      for (let n = 1; n <= name.length; n += 1) {
        const key = name.slice(0, n);
        const exact = canon.find((b) => b.aliases.includes(key));
        const expected = exact ? [exact] : canon.filter((b) => plain(b.name).startsWith(key));
        expect(findBooks(key).map((b) => b.name), key).toEqual(expected.map((b) => b.name));
      }
    }
    expect(findBooks('ecclesi').map((b) => b.name)).toEqual(['Ecclesiastes']);
    expect(findBooks('Esther').map((b) => b.name)).toEqual(['Esther']);
    expect(findBooks('Maccabees').map((b) => b.name)).toEqual(['1 Maccabees', '2 Maccabees']);
  });
});
