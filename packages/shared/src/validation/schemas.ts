import { z } from 'zod';
import { FONT_FAMILIES, colour, id, name } from './primitives';
import { BIBLE_REVEAL, bibleRevealSchema } from './bibleReveal';
import { FULL_FRAME, internalOperationSchemas, productionOperationSchemas, rectSchema } from './production';

export { FONT_FAMILIES };

export const LIMITS = { slidesPerPresentation: 500, versesPerRequest: 200, searchPageSize: 50 } as const;

const translationCode = z.string().regex(/^[A-Z0-9]{2,12}$/);
export const themeIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

/** 1 to 66, then the Apocrypha from 67. */
const bookNumber = z.number().int().min(1).max(80);

export const referenceSchema = z.object({
  bookNumber,
  chapterStart: z.number().int().min(1).max(150),
  verseStart: z.number().int().min(1).max(176),
  chapterEnd: z.number().int().min(1).max(150),
  verseEnd: z.number().int().min(1).max(176),
});
export type ReferenceInput = z.infer<typeof referenceSchema>;

export const displayConfigSchema = z.object({
  showReference: z.boolean().default(true),
  showVerseNumbers: z.boolean().default(true),
  fontScale: z.number().min(0.5).max(1.5).default(1),
});
export type DisplayConfig = z.infer<typeof displayConfigSchema>;

export const slideVerseSchema = z.object({
  chapter: z.number().int().min(1),
  verse: z.number().int().min(1),
  text: z.string().max(2000),
});
export type SlideVerse = z.infer<typeof slideVerseSchema>;

const percent = z.number().min(0).max(30);

export const THEME_DESIGNS = ['plain', 'glow', 'vignette', 'bands', 'frame', 'horizon'] as const;

export const themeSchema = z.object({
  id: themeIdSchema,
  name,
  description: z.string().max(200).default(''),
  fontFamily: z.enum(FONT_FAMILIES),
  /** Percentage of the output height. */
  fontSize: z.number().min(2).max(16),
  fontWeight: z.number().int().min(300).max(800),
  textColour: colour,
  backgroundColour: colour,
  /** Optional second colour for a vertical gradient. */
  backgroundColourEnd: colour.nullable().default(null),
  accentColour: colour,
  textAlign: z.enum(['left', 'center', 'right']),
  verticalAlign: z.enum(['top', 'middle', 'bottom']),
  lineHeight: z.number().min(1).max(2.2),
  /** Percentages of the output width (left, right) and height (top, bottom). */
  safeMargins: z.object({ top: percent, right: percent, bottom: percent, left: percent }),
  verseNumberStyle: z.enum(['superscript', 'inline', 'hidden']),
  referencePosition: z.enum(['above', 'below']),
  decoration: z.enum(['none', 'rule', 'bar']),
  /** Where scripture sits on the picture. Margins are inside this area. */
  area: rectSchema.default(FULL_FRAME),
  /** A pattern drawn over the background colour in the accent colour. */
  design: z.enum(THEME_DESIGNS).default('plain'),
  /** An image or video from the media library behind the text. */
  backgroundMediaId: id.nullable().default(null),
  /** How much that picture is darkened, so text stays readable. */
  backgroundDim: z.number().min(0).max(1).default(0.45),
  /** Optional box behind the text. */
  panelColour: colour.nullable().default(null),
  panelOpacity: z.number().min(0).max(1).default(0.7),
  panelRadius: z.number().min(0).max(10).default(1.5),
  textShadow: z.enum(['none', 'soft', 'strong']).default('none'),
  textCase: z.enum(['normal', 'upper']).default('normal'),
});
export type Theme = z.infer<typeof themeSchema>;

export const SHORTCUT_ACTIONS = [
  'search.focus', 'nav.home', 'nav.bible', 'nav.presentations', 'nav.settings',
  'nav.production', 'nav.cameras', 'nav.graphics', 'nav.audio', 'nav.recordings', 'nav.media',
  'production.take', 'production.cut', 'recording.toggle',
  'output.project', 'output.clear', 'output.next', 'output.previous',
  'scripture.favourite', 'scripture.addToPresentation', 'scripture.copy',
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  'search.focus': 'Ctrl+K',
  'nav.home': 'Ctrl+1',
  'nav.bible': 'Ctrl+2',
  'nav.presentations': 'Ctrl+3',
  'nav.settings': 'Ctrl+,',
  'nav.production': 'Ctrl+4',
  'nav.cameras': 'Ctrl+5',
  'nav.graphics': 'Ctrl+6',
  'nav.audio': 'Ctrl+7',
  'nav.recordings': 'Ctrl+8',
  'nav.media': 'Ctrl+9',
  'production.take': 'F6',
  'production.cut': 'F7',
  'recording.toggle': 'Ctrl+Shift+R',
  'output.project': 'Ctrl+Enter',
  'output.clear': 'F8',
  'output.next': 'PageDown',
  'output.previous': 'PageUp',
  'scripture.favourite': 'Ctrl+D',
  'scripture.addToPresentation': 'Ctrl+Shift+A',
  'scripture.copy': 'Ctrl+Shift+C',
};

const partSize = z.number().min(0.5).max(3).default(1);
/** Sizes of the parts of projected scripture, on top of the theme and the overall size. */
export const scriptureSizesSchema = z.object({ bookName: partSize, text: partSize, numbers: partSize });
export type ScriptureSizes = z.infer<typeof scriptureSizesSchema>;
export const SCRIPTURE_SIZES: ScriptureSizes = { bookName: 1, text: 1, numbers: 1 };

export const settingsSchema = z.object({
  appearance: z.enum(['charcoal', 'midnight', 'light']).default('charcoal'),
  readerFontSize: z.number().int().min(13).max(28).default(17),
  defaultTranslation: translationCode.default('KJV'),
  defaultThemeId: themeIdSchema.default('classic-church'),
  outputDisplayId: z.number().nullable().default(null),
  outputMode: z.enum(['fullscreen', 'windowed']).default('fullscreen'),
  activePresentationId: id.nullable().default(null),
  shortcuts: z.partialRecord(z.enum(SHORTCUT_ACTIONS), z.string().min(1).max(40)).default({}),
  /** Makes all projected scripture larger or smaller, on top of the theme's own size. */
  scriptureScale: z.number().min(0.4).max(2.5).default(1),
  scriptureSizes: scriptureSizesSchema.default(SCRIPTURE_SIZES),
  /** Where scripture sits when it is laid over live video. */
  lowerArea: rectSchema.default({ x: 0, y: 66, width: 100, height: 34 }),
  /** The Bible that opens beside scripture laid over live video. */
  bibleReveal: bibleRevealSchema.default(BIBLE_REVEAL),
  phonesEnabled: z.boolean().default(false),
  /** Size of recordings and of the virtual camera's source picture. */
  pictureSize: z.enum(['1280x720', '1920x1080']).default('1280x720'),
  fadeMs: z.number().int().min(100).max(5000).default(600),
  /** How long a camera takes to zoom to a new place. */
  zoomMs: z.number().int().min(0).max(5000).default(1000),
  masterGainDb: z.number().min(-60).max(12).default(0),
  /** Holds sound back in recordings, to match cameras that are slower than microphones. */
  soundDelayMs: z.number().int().min(0).max(500).default(0),
  /** Where monitored sound is heard. Null is the Windows default device. */
  monitorDeviceId: z.string().min(1).max(300).nullable().default(null),
});
export type Settings = z.infer<typeof settingsSchema>;

const settingsPatch = z.object({
  appearance: settingsSchema.shape.appearance.unwrap(),
  readerFontSize: settingsSchema.shape.readerFontSize.unwrap(),
  defaultTranslation: settingsSchema.shape.defaultTranslation.unwrap(),
  defaultThemeId: settingsSchema.shape.defaultThemeId.unwrap(),
  outputDisplayId: settingsSchema.shape.outputDisplayId.unwrap(),
  outputMode: settingsSchema.shape.outputMode.unwrap(),
  activePresentationId: settingsSchema.shape.activePresentationId.unwrap(),
  shortcuts: settingsSchema.shape.shortcuts.unwrap(),
  scriptureScale: settingsSchema.shape.scriptureScale.unwrap(),
  scriptureSizes: settingsSchema.shape.scriptureSizes.unwrap(),
  lowerArea: settingsSchema.shape.lowerArea.unwrap(),
  bibleReveal: settingsSchema.shape.bibleReveal.unwrap(),
  phonesEnabled: settingsSchema.shape.phonesEnabled.unwrap(),
  pictureSize: settingsSchema.shape.pictureSize.unwrap(),
  fadeMs: settingsSchema.shape.fadeMs.unwrap(),
  zoomMs: settingsSchema.shape.zoomMs.unwrap(),
  masterGainDb: settingsSchema.shape.masterGainDb.unwrap(),
  soundDelayMs: settingsSchema.shape.soundDelayMs.unwrap(),
  monitorDeviceId: settingsSchema.shape.monitorDeviceId.unwrap(),
}).partial().strict();
export type SettingsPatch = z.infer<typeof settingsPatch>;

export const searchModeSchema = z.enum(['auto', 'reference', 'phrase', 'keyword', 'any']);
export type SearchMode = z.infer<typeof searchModeSchema>;

const references = z.array(referenceSchema).min(1).max(50);
const none = z.undefined();

/** Every operation the interface may ask the database process to run, with its input shape. */
export const dbOperationSchemas = {
  'status.get': none,
  'bible.books': none,
  'bible.translations': none,
  'bible.chapter': z.object({ translation: translationCode, bookNumber, chapter: z.number().int().min(1).max(150) }),
  'bible.passages': z.object({ translation: translationCode, references }),
  'bible.search': z.object({
    query: z.string().max(300),
    mode: searchModeSchema,
    translation: translationCode,
    bookNumber: bookNumber.nullable().default(null),
    limit: z.number().int().min(1).max(100).default(LIMITS.searchPageSize),
    offset: z.number().int().min(0).max(40_000).default(0),
  }),
  'bible.suggest': z.object({ query: z.string().max(300), translation: translationCode }),
  'history.list': z.object({ kind: z.enum(['search', 'projection']), limit: z.number().int().min(1).max(100).default(20) }),
  'history.addSearch': z.object({ query: z.string().trim().min(1).max(300), mode: searchModeSchema, translation: translationCode, resultCount: z.number().int().min(0) }),
  'history.addProjection': z.object({ translation: translationCode, reference: referenceSchema }),
  'history.clear': z.object({ kind: z.enum(['search', 'projection']) }),
  'favourites.list': none,
  'favourites.add': z.object({ translation: translationCode, reference: referenceSchema }),
  'favourites.remove': z.object({ id }),
  'favourites.setCollection': z.object({ id, collectionId: id.nullable() }),
  'collections.list': none,
  'collections.create': z.object({ name }),
  'collections.rename': z.object({ id, name }),
  'collections.delete': z.object({ id }),
  'presentations.list': none,
  'presentations.get': z.object({ id }),
  'presentations.create': z.object({ name }),
  'presentations.rename': z.object({ id, name }),
  'presentations.duplicate': z.object({ id }),
  'presentations.delete': z.object({ id }),
  'presentations.setTheme': z.object({ id, themeId: themeIdSchema.nullable() }),
  'slides.addScripture': z.object({ presentationId: id, translation: translationCode, references }),
  'slides.update': z.object({ id, themeId: themeIdSchema.nullable().optional(), displayConfig: displayConfigSchema.optional() }),
  'slides.reorder': z.object({ presentationId: id, slideIds: z.array(id).max(LIMITS.slidesPerPresentation) }),
  'slides.remove': z.object({ presentationId: id, slideIds: z.array(id).min(1).max(LIMITS.slidesPerPresentation) }),
  'settings.get': none,
  'settings.update': settingsPatch,
  ...productionOperationSchemas,
  ...internalOperationSchemas,
} as const;
export type DbOperation = keyof typeof dbOperationSchemas;
export type DbInput<K extends DbOperation> = z.input<(typeof dbOperationSchemas)[K]>;
export type DbParsedInput<K extends DbOperation> = z.output<(typeof dbOperationSchemas)[K]>;

/** One screen of scripture, as the output window shows it. */
export const liveSlideSchema = z.object({
  id: z.string().min(1).max(80),
  reference: z.string().max(120),
  translation: translationCode,
  verses: z.array(slideVerseSchema).min(1).max(LIMITS.versesPerRequest),
  themeId: themeIdSchema.nullable(),
  display: displayConfigSchema,
});
export type LiveSlide = z.infer<typeof liveSlideSchema>;

export const deckSchema = z.object({
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('bible') }),
    z.object({ kind: z.literal('presentation'), presentationId: id, name: z.string().max(120) }),
  ]),
  slides: z.array(liveSlideSchema).min(1).max(LIMITS.slidesPerPresentation),
});
export type Deck = z.infer<typeof deckSchema>;

export const outputCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PROJECT_SCRIPTURE'), deck: deckSchema, index: z.number().int().min(0) }),
  z.object({ type: z.literal('CLEAR_OUTPUT') }),
  z.object({ type: z.literal('NEXT_SLIDE') }),
  z.object({ type: z.literal('PREVIOUS_SLIDE') }),
  // Edits to the presentation being shown: the current slide is kept by id.
  z.object({ type: z.literal('UPDATE_PRESENTATION'), presentationId: id, name: z.string().max(120), slides: z.array(liveSlideSchema).max(LIMITS.slidesPerPresentation) }),
]);
export type OutputCommand = z.infer<typeof outputCommandSchema>;
