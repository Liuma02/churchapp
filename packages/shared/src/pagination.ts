import type { ReferenceInput, SlideVerse } from './validation/schemas';

/** Longest text kept on one slide; longer passages continue on the next at a verse boundary. */
export const MAX_SLIDE_CHARACTERS = 420;

export function paginateVerses(verses: readonly SlideVerse[], maxCharacters = MAX_SLIDE_CHARACTERS): SlideVerse[][] {
  const pages: SlideVerse[][] = [];
  let page: SlideVerse[] = [];
  let length = 0;
  for (const verse of verses) {
    if (page.length > 0 && length + verse.text.length > maxCharacters) {
      pages.push(page);
      page = [];
      length = 0;
    }
    page.push(verse);
    length += verse.text.length;
  }
  if (page.length > 0) pages.push(page);
  return pages;
}

export function referenceForVerses(bookNumber: number, verses: readonly SlideVerse[]): ReferenceInput {
  const first = verses[0];
  const last = verses.at(-1);
  if (!first || !last) throw new RangeError('A passage needs at least one verse');
  return { bookNumber, chapterStart: first.chapter, verseStart: first.verse, chapterEnd: last.chapter, verseEnd: last.verse };
}

/** Groups verses into runs without gaps, so "1, 2, 3, 7" becomes 1-3 and 7. */
export function contiguousRuns(verses: readonly SlideVerse[]): SlideVerse[][] {
  const runs: SlideVerse[][] = [];
  for (const verse of verses) {
    const run = runs.at(-1);
    const previous = run?.at(-1);
    if (run && previous && previous.chapter === verse.chapter && previous.verse + 1 === verse.verse) run.push(verse);
    else runs.push([verse]);
  }
  return runs;
}
