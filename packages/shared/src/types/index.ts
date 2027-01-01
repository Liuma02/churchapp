import type { DbOperation, Deck, DisplayConfig, LiveSlide, ReferenceInput, ScriptureSizes, SearchMode, Settings, SlideVerse, Theme } from '../validation/schemas';
import type { BibleReveal } from '../validation/bibleReveal';
import type { LayerRect } from '../validation/production';
import type { PairedPhone, ProductionLibrary, ProgramFrame, Recording } from './production';

export * from './production';

export interface Book { bookNumber: number; name: string; abbreviation: string; testament: 'OT' | 'NT' | 'AP'; chapterCount: number }
export interface Translation { code: string; name: string; language: string; source: string; licence: string; version: string; verseCount: number }
export interface Chapter { bookNumber: number; chapter: number; title: string | null; verses: SlideVerse[] }
export interface Passage { reference: ReferenceInput; label: string; translation: string; verses: SlideVerse[] }

export interface SearchHit { bookNumber: number; bookName: string; chapter: number; verse: number; text: string; marked: string }
export interface SearchResponse {
  /** How the query was understood. */
  interpretation: 'reference' | 'phrase' | 'keyword' | 'prefix' | 'any' | 'none';
  hits: SearchHit[];
  total: number;
  offset: number;
  references: Array<{ label: string; reference: ReferenceInput }>;
  /** A problem with the reference typed, with choices when it was ambiguous. */
  problem: { message: string; candidates: string[] } | null;
  /** KJV location of a phrase remembered from a modern translation. */
  modernWording: string | null;
  elapsedMs: number;
}
export interface Suggestion { kind: 'reference' | 'book' | 'history' | 'verse'; label: string; detail: string; query: string }

export interface HistoryEntry { id: number; kind: 'search' | 'projection'; query: string; mode: SearchMode | null; translation: string; reference: ReferenceInput | null; resultCount: number | null; createdAt: string }
export interface Favourite { id: number; label: string; translation: string; reference: ReferenceInput; text: string; collectionId: number | null; createdAt: string }
export interface Collection { id: number; name: string; count: number }

export interface PresentationSummary { id: number; name: string; themeId: string | null; slideCount: number; createdAt: string; updatedAt: string }
export interface Slide { id: number; position: number; slideType: 'scripture'; label: string; reference: ReferenceInput; translation: string; text: string; verses: SlideVerse[]; themeId: string | null; displayConfig: DisplayConfig }
export interface Presentation extends PresentationSummary { slides: Slide[] }

export interface DatabaseStatus {
  bible: { path: string; schemaVersion: number; sizeBytes: number; translations: Translation[] };
  application: { path: string; schemaVersion: number; sizeBytes: number };
  sqliteVersion: string; fts5: boolean; journalMode: string; foreignKeys: boolean;
}

export interface DbOutputs {
  'status.get': DatabaseStatus;
  'bible.books': Book[];
  'bible.translations': Translation[];
  'bible.chapter': Chapter;
  'bible.passages': Passage[];
  'bible.search': SearchResponse;
  'bible.suggest': Suggestion[];
  'history.list': HistoryEntry[];
  'history.addSearch': null;
  'history.addProjection': null;
  'history.clear': null;
  'favourites.list': Favourite[];
  'favourites.add': Favourite;
  'favourites.remove': null;
  'favourites.setCollection': null;
  'collections.list': Collection[];
  'collections.create': Collection;
  'collections.rename': null;
  'collections.delete': null;
  'presentations.list': PresentationSummary[];
  'presentations.get': Presentation;
  'presentations.create': Presentation;
  'presentations.rename': PresentationSummary;
  'presentations.duplicate': Presentation;
  'presentations.delete': null;
  'presentations.setTheme': Presentation;
  'slides.addScripture': Presentation;
  'slides.update': Presentation;
  'slides.reorder': Presentation;
  'slides.remove': Presentation;
  'settings.get': Settings;
  'settings.update': Settings;
  'production.library': ProductionLibrary;
  'scenes.save': ProductionLibrary;
  'scenes.delete': ProductionLibrary;
  'scenes.reorder': ProductionLibrary;
  'cameras.save': ProductionLibrary;
  'cameras.delete': ProductionLibrary;
  'graphics.save': ProductionLibrary;
  'graphics.delete': ProductionLibrary;
  'media.rename': ProductionLibrary;
  'media.describe': ProductionLibrary;
  'media.add': ProductionLibrary;
  'media.remove': ProductionLibrary;
  'audio.save': ProductionLibrary;
  'audio.delete': ProductionLibrary;
  'recordings.list': Recording[];
  'recordings.rename': Recording[];
  'recordings.start': Recording;
  'recordings.finish': Recording[];
  'recordings.remove': Recording[];
  'phones.list': PairedPhone[];
  'phones.add': PairedPhone;
  'phones.seen': null;
  'phones.remove': ProductionLibrary;
}
// Compile-time check that every operation has an output type.
type Missing = Exclude<DbOperation, keyof DbOutputs>;
export type AllOperationsTyped = [Missing] extends [never] ? true : never;
export const allOperationsTyped: AllOperationsTyped = true;

export type Result<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

/** Lifecycle of the database process as the interface sees it. */
export type DatabasePhase =
  | { phase: 'starting' }
  | { phase: 'importing'; done: number; total: number; label: string }
  | { phase: 'ready' }
  | { phase: 'error'; message: string };

export interface DisplayInfo { id: number; label: string; width: number; height: number; primary: boolean }
export interface OutputState {
  window: 'closed' | 'opening' | 'ready';
  /** True while scripture is actually on the output. */
  live: boolean;
  /** When the Bible beside the scripture began to rise. Null when it is not in use. */
  bibleSince: number | null;
  deck: Deck | null;
  index: number;
  displayLabel: string | null;
  mode: 'fullscreen' | 'windowed';
}
export interface OutputFrame { slide: LiveSlide | null; theme: Theme; program: ProgramFrame; scale: number; sizes: ScriptureSizes; lowerArea: LayerRect; bible: BibleReveal; bibleSince: number | null }

export interface ThemeEntry { theme: Theme; builtIn: boolean }
export interface AppInfo { version: string; electron: string; chrome: string; node: string; platform: string; dataPath: string; databasePath: string; recordingsPath: string }
