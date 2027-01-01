import {
  contiguousRuns, paginateVerses, referenceForVerses,
  type Chapter, type Collection, type Favourite, type HistoryEntry, type LiveSlide, type ReferenceInput, type SearchMode, type SearchResponse, type SlideVerse,
} from '@studio/shared';
import { firstChapter, firstVerse, formatReference, isWholeChapters, verseCount } from '@studio/scripture-engine';
import { create } from 'zustand';
import { call, messageOf } from '../hooks/api';
import { bookName, useApp } from './app';
import { sendOutput } from './output';
import { addScripture } from './presentations';
import { attempt, notify, useUi } from './ui';

export interface SelectedVerse extends SlideVerse { bookNumber: number }
export const verseKey = (v: { bookNumber: number; chapter: number; verse: number }): number => v.bookNumber * 1_000_000 + v.chapter * 1000 + v.verse;

interface BibleState {
  translation: string; bookNumber: number; chapter: number;
  data: Chapter | null; loadError: string | null;
  selection: SelectedVerse[]; anchor: number | null; focusVerse: number | null;
  query: string; mode: SearchMode; bookFilter: number | null;
  results: SearchResponse | null; resultIndex: number; searching: boolean; searchError: string | null;
  favourites: Favourite[]; collections: Collection[]; recentSearches: HistoryEntry[]; recentProjections: HistoryEntry[];
}
export const useBible = create<BibleState>()(() => ({
  translation: 'KJV', bookNumber: 43, chapter: 3, data: null, loadError: null,
  selection: [], anchor: null, focusVerse: null,
  query: '', mode: 'auto', bookFilter: null, results: null, resultIndex: 0, searching: false, searchError: null,
  favourites: [], collections: [], recentSearches: [], recentProjections: [],
}));
const { getState: get, setState: set } = useBible;

export function labelOf(ref: ReferenceInput): string {
  return formatReference({ ...ref, bookName: bookName(ref.bookNumber), wholeChapters: isWholeChapters(ref) });
}

// ---- Reading -------------------------------------------------------------------------------

let request = 0;
export async function openChapter(bookNumber: number, chapter: number, focusVerse: number | null = null): Promise<Chapter | null> {
  const mine = ++request;
  set({ bookNumber, chapter, loadError: null, focusVerse, results: null });
  try {
    const data = await call('bible.chapter', { translation: get().translation, bookNumber, chapter });
    if (mine === request) set({ data });
    return data;
  } catch (error) {
    if (mine === request) set({ data: null, loadError: messageOf(error) });
    return null;
  }
}

export async function stepChapter(direction: 1 | -1): Promise<void> {
  const { books } = useApp.getState();
  let { bookNumber, chapter } = get();
  chapter += direction;
  if (chapter < firstChapter(bookNumber)) { bookNumber -= 1; chapter = books[bookNumber - 1]?.chapterCount ?? 0; }
  else if (chapter > (books[bookNumber - 1]?.chapterCount ?? 0)) { bookNumber += 1; chapter = firstChapter(bookNumber); }
  if (bookNumber < 1 || bookNumber > books.length) return;
  await openChapter(bookNumber, chapter);
}

export async function setTranslation(translation: string): Promise<void> {
  set({ translation, selection: [], anchor: null });
  await openChapter(get().bookNumber, get().chapter);
}

/** Opens a passage and selects all of it. */
export async function openReference(ref: ReferenceInput): Promise<void> {
  useUi.getState().go('bible');
  await attempt(async () => {
    const [chapter, passages] = await Promise.all([
      openChapter(ref.bookNumber, ref.chapterStart, ref.verseStart),
      call('bible.passages', { translation: get().translation, references: [ref] }),
    ]);
    if (chapter) set({ selection: passages[0]!.verses.map((v) => ({ ...v, bookNumber: ref.bookNumber })), anchor: ref.verseStart });
  });
}

// ---- Selection -----------------------------------------------------------------------------

/** Click selects one verse, Ctrl adds or removes one, Shift extends from the last one chosen. */
export function selectVerse(verse: number, how: 'one' | 'toggle' | 'extend'): void {
  const { data, bookNumber, selection, anchor } = get();
  if (!data) return;
  const chosen = data.verses.filter((v) => (how === 'extend' && anchor !== null ? v.verse >= Math.min(anchor, verse) && v.verse <= Math.max(anchor, verse) : v.verse === verse)).map((v) => ({ ...v, bookNumber }));
  if (how === 'toggle') {
    const key = verseKey({ bookNumber, chapter: data.chapter, verse });
    const without = selection.filter((v) => verseKey(v) !== key);
    set({ selection: without.length < selection.length ? without : [...selection, ...chosen].sort((a, b) => verseKey(a) - verseKey(b)), anchor: verse, focusVerse: verse });
  } else set({ selection: chosen, anchor: how === 'extend' ? (anchor ?? verse) : verse, focusVerse: verse });
}
export async function stepVerse(direction: 1 | -1, extend = false): Promise<void> {
  const { data, focusVerse } = get();
  if (!data) return;
  const [first, last] = [data.verses[0]!.verse, data.verses.at(-1)!.verse];
  const next = focusVerse === null ? (direction === 1 ? first : last) : focusVerse + direction;
  if (next >= first && next <= last) { selectVerse(next, extend ? 'extend' : 'one'); return; }
  if (extend) return;
  await stepChapter(direction);
  const opened = get().data;
  if (opened && opened !== data) selectVerse((direction === 1 ? opened.verses[0]! : opened.verses.at(-1)!).verse, 'one');
}
export function selectChapter(): void {
  const { data, bookNumber } = get();
  if (data) set({ selection: data.verses.map((v) => ({ ...v, bookNumber })), anchor: data.verses[0]!.verse });
}
export const clearSelection = (): void => set({ selection: [], anchor: null, focusVerse: null });

export interface SelectedPassage { reference: ReferenceInput; label: string; verses: SelectedVerse[] }
export function passagesIn(selection: readonly SelectedVerse[]): SelectedPassage[] {
  const byBook = new Map<number, SelectedVerse[]>();
  for (const v of selection) byBook.set(v.bookNumber, [...(byBook.get(v.bookNumber) ?? []), v]);
  return [...byBook].flatMap(([bookNumber, verses]) => {
    const runs: SelectedVerse[][] = [];
    for (const run of contiguousRuns(verses) as SelectedVerse[][]) {
      const previous = runs.at(-1)?.at(-1);
      // A passage may run on from the last verse of one chapter to the first of the next.
      if (previous && run[0]!.chapter === previous.chapter + 1 && run[0]!.verse === firstVerse(bookNumber, run[0]!.chapter) && previous.verse === verseCount(bookNumber, previous.chapter)) runs.at(-1)!.push(...run);
      else runs.push([...run]);
    }
    return runs.map((run) => { const reference = referenceForVerses(bookNumber, run); return { reference, label: labelOf(reference), verses: run }; });
  });
}

// ---- Actions on passages -------------------------------------------------------------------

const DISPLAY = { showReference: true, showVerseNumbers: true, fontScale: 1 };
function liveSlide(translation: string, bookNumber: number, verses: SlideVerse[]): LiveSlide {
  const ref = referenceForVerses(bookNumber, verses);
  return { id: `${translation}.${bookNumber}.${ref.chapterStart}.${ref.verseStart}-${ref.chapterEnd}.${ref.verseEnd}`, reference: labelOf(ref), translation, verses, themeId: null, display: DISPLAY };
}

/**
 * One verse is projected inside its whole chapter, so Next continues with the following verse.
 * Several verses become their own deck, paged where they are too long for one screen.
 */
export async function projectPassages(passages: ReadonlyArray<{ reference: ReferenceInput; verses: SlideVerse[] }>, translation = get().translation): Promise<void> {
  const first = passages[0];
  if (!first) { notify('Select a verse to project first.'); return; }
  await attempt(async () => {
    const { bookNumber, chapterStart: chapter } = first.reference;
    if (passages.length === 1 && first.verses.length === 1) {
      const { verses } = await call('bible.chapter', { translation, bookNumber, chapter });
      const slides = verses.map((v) => liveSlide(translation, bookNumber, [v]));
      await sendOutput({ type: 'PROJECT_SCRIPTURE', deck: { source: { kind: 'bible' }, slides }, index: verses.findIndex((v) => v.verse === first.verses[0]!.verse) });
    } else {
      const slides = passages.flatMap((p) => paginateVerses(p.verses).map((page) => liveSlide(translation, p.reference.bookNumber, page.map(({ chapter: c, verse, text }) => ({ chapter: c, verse, text })))));
      await sendOutput({ type: 'PROJECT_SCRIPTURE', deck: { source: { kind: 'bible' }, slides }, index: 0 });
    }
    for (const p of passages) await call('history.addProjection', { translation, reference: p.reference });
    set({ recentProjections: await call('history.list', { kind: 'projection', limit: 20 }) });
  });
}
export const projectReference = (reference: ReferenceInput, translation: string): Promise<unknown> =>
  attempt(async () => projectPassages(await call('bible.passages', { translation, references: [reference] }), translation));

export async function copyPassages(passages: ReadonlyArray<{ label: string; verses: SlideVerse[] }>, translation = get().translation): Promise<void> {
  if (passages.length === 0) return;
  await window.studio.system.copy(passages.map((p) => `${p.verses.map((v) => v.text).join(' ')}\n${p.label} (${translation})`).join('\n\n'));
  notify(`Copied ${passages.map((p) => p.label).join(', ')}`);
}

export async function toggleFavourites(passages: ReadonlyArray<{ reference: ReferenceInput; label: string }>, translation = get().translation): Promise<void> {
  if (passages.length === 0) return;
  await attempt(async () => {
    const existing = passages.map((p) => get().favourites.find((f) => f.translation === translation && f.label === p.label));
    if (existing.every(Boolean)) for (const f of existing) await call('favourites.remove', { id: f!.id });
    else for (const p of passages) await call('favourites.add', { translation, reference: p.reference });
    await refreshFavourites();
    notify(existing.every(Boolean) ? 'Removed from favourites' : `Added ${passages.map((p) => p.label).join(', ')} to favourites`);
  });
}
export const addToPresentation = async (passages: ReadonlyArray<{ reference: ReferenceInput }>, translation = get().translation): Promise<void> => {
  if (passages.length === 0) notify('Select a verse to add first.');
  else await addScripture(passages.map((p) => p.reference), translation);
};

export async function refreshFavourites(): Promise<void> {
  const [favourites, collections] = await Promise.all([call('favourites.list'), call('collections.list')]);
  set({ favourites, collections });
}
export async function loadBible(): Promise<void> {
  await attempt(async () => {
    set({ translation: useApp.getState().settings.defaultTranslation });
    const [, , recentSearches, recentProjections] = await Promise.all([
      openChapter(get().bookNumber, get().chapter), refreshFavourites(),
      call('history.list', { kind: 'search', limit: 20 }), call('history.list', { kind: 'projection', limit: 20 }),
    ]);
    set({ recentSearches, recentProjections });
  });
}

// ---- Search --------------------------------------------------------------------------------

let searchRequest = 0;
export async function runSearch(patch: Partial<Pick<BibleState, 'query' | 'mode' | 'bookFilter'>> = {}): Promise<void> {
  set(patch);
  const { query, mode, bookFilter, translation } = get();
  if (!query.trim()) { searchRequest += 1; set({ results: null, searchError: null, searching: false }); return; }
  const mine = ++searchRequest;
  useUi.getState().go('bible');
  set({ searching: true, searchError: null });
  try {
    const results = await call('bible.search', { query, mode, translation, bookNumber: bookFilter });
    if (mine !== searchRequest) return;
    if (results.total > 0) {
      await call('history.addSearch', { query: query.trim(), mode, translation, resultCount: results.total });
      set({ recentSearches: await call('history.list', { kind: 'search', limit: 20 }) });
      if (mine !== searchRequest) return; // a newer search began while this one was being noted
    }
    // A single reference goes straight to the page; everything else is a list to choose from.
    if (results.interpretation === 'reference' && results.references.length === 1) await openReference(results.references[0]!.reference);
    else set({ results, resultIndex: 0 });
  } catch (error) {
    if (mine === searchRequest) set({ searchError: messageOf(error), results: null });
  } finally { if (mine === searchRequest) set({ searching: false }); }
}

export async function loadMoreResults(): Promise<void> {
  const { results, query, mode, bookFilter, translation, searching } = get();
  if (!results || searching || results.hits.length >= results.total) return;
  const mine = ++searchRequest;
  set({ searching: true });
  await attempt(async () => {
    const more = await call('bible.search', { query, mode, translation, bookNumber: bookFilter, offset: results.hits.length });
    if (mine === searchRequest) set({ results: { ...results, hits: [...results.hits, ...more.hits] } });
  });
  if (mine === searchRequest) set({ searching: false });
}
export const closeResults = (): void => { searchRequest += 1; set({ results: null, searchError: null, searching: false }); };
