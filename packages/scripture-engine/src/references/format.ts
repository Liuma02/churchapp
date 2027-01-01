import type { ScriptureReference } from '../types';

/** Canonical display form; parsing the result yields the same passage. */
export function formatReference(ref: Omit<ScriptureReference, 'bookNumber'>): string {
  const { bookName, chapterStart: c1, verseStart: v1, chapterEnd: c2, verseEnd: v2, wholeChapters } = ref;
  const name = bookName === 'Psalms' && c1 === c2 ? 'Psalm' : bookName;
  if (wholeChapters) return c1 === c2 ? `${name} ${c1}` : `${name} ${c1}-${c2}`;
  if (c1 !== c2) return `${name} ${c1}:${v1}-${c2}:${v2}`;
  return v1 === v2 ? `${name} ${c1}:${v1}` : `${name} ${c1}:${v1}-${v2}`;
}
