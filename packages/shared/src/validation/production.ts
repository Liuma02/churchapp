import { z } from 'zod';
import { FONT_FAMILIES, colour, id, name } from './primitives';

export const PRODUCTION_LIMITS = { layersPerScene: 8, scenes: 100, liveGraphics: 8, transitionMs: 5000 } as const;

/** A device is remembered by id and by name, because Windows can give it a new id on another USB port. */
const deviceId = z.string().min(1).max(300);
const deviceLabel = z.string().max(200);
const share = z.number().min(-100).max(200);

export const rectSchema = z.object({ x: share, y: share, width: z.number().min(1).max(200), height: z.number().min(1).max(200) });
export type LayerRect = z.infer<typeof rectSchema>;
export const FULL_FRAME: LayerRect = { x: 0, y: 0, width: 100, height: 100 };

const layerBase = {
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  /** Percentages of the picture. */
  rect: rectSchema.default(FULL_FRAME),
  opacity: z.number().min(0).max(1).default(1),
  visible: z.boolean().default(true),
};
const fit = z.enum(['cover', 'contain']).default('cover');
export const layerSchema = z.discriminatedUnion('kind', [
  z.object({ ...layerBase, kind: z.literal('camera'), cameraId: id, fit }),
  z.object({ ...layerBase, kind: z.literal('media'), mediaId: id, fit, loop: z.boolean().default(false), sound: z.boolean().default(true) }),
  z.object({ ...layerBase, kind: z.literal('colour'), colour }),
]);
export type Layer = z.infer<typeof layerSchema>;
const layers = z.array(layerSchema).max(PRODUCTION_LIMITS.layersPerScene)
  .refine((all) => new Set(all.map((l) => l.id)).size === all.length, 'Layers must have different ids');

/** Scripture while a scene is on air: alone, in a box over the picture, or beside a Bible that opens. */
export const SCRIPTURE_STYLES = ['full', 'lower', 'bible'] as const;
export type ScriptureStyle = (typeof SCRIPTURE_STYLES)[number];

export const GRAPHIC_KINDS = ['lower-third', 'title', 'ticker', 'logo', 'countdown', 'html'] as const;
export type GraphicKind = (typeof GRAPHIC_KINDS)[number];
export const GRAPHIC_POSITIONS = ['top-left', 'top-right', 'center', 'bottom-left', 'bottom-center', 'bottom-right', 'custom'] as const;
export const graphicConfigSchema = z.object({
  text: z.string().max(500).default(''),
  subtext: z.string().max(300).default(''),
  mediaId: id.nullable().default(null),
  position: z.enum(GRAPHIC_POSITIONS).default('bottom-left'),
  /** Used when the position is custom: percentages of the picture. */
  area: rectSchema.default({ x: 5, y: 70, width: 50, height: 20 }),
  fontFamily: z.enum(FONT_FAMILIES).default('Archivo'),
  /** Text height, or logo width, as a percentage of the picture. */
  size: z.number().min(2).max(60).default(5),
  textColour: colour.default('#ffffff'),
  backgroundColour: colour.default('#16181b'),
  backgroundOpacity: z.number().min(0).max(1).default(0.88),
  accentColour: colour.default('#cfa662'),
  animation: z.enum(['slide', 'fade', 'none']).default('slide'),
  /** Length of a countdown. It starts when the graphic goes live. */
  seconds: z.number().int().min(1).max(86_400).default(300),
  html: z.string().max(100_000).default(''),
});
export type GraphicConfig = z.infer<typeof graphicConfigSchema>;

const frameSize = z.enum(['640x480', '1280x720', '1920x1080']);
const gainDb = z.number().min(-60).max(12);

export const MAX_ZOOM = 5;
/** What part of a camera's picture is shown. `x` and `y` are the middle of it, from 0 to 1, before any mirroring. */
export const cameraViewSchema = z.object({ zoom: z.number().min(1).max(MAX_ZOOM), x: z.number().min(0).max(1), y: z.number().min(0).max(1), /** How long the move there takes. */ ms: z.number().int().min(0).max(5000), /** One of many small moves, so it does not slow down at its end. */ steady: z.boolean().optional() });
export type CameraView = z.infer<typeof cameraViewSchema>;
export const WHOLE_PICTURE: CameraView = { zoom: 1, x: 0.5, y: 0.5, ms: 0 };

/** Operations the interface may run. Each returns the whole library, which is small. */
export const productionOperationSchemas = {
  'production.library': z.undefined(),
  'scenes.save': z.object({ id: id.nullable(), name, layers }),
  'scenes.delete': z.object({ id }),
  'scenes.reorder': z.object({ ids: z.array(id).max(PRODUCTION_LIMITS.scenes) }),
  'cameras.save': z.object({ id: id.nullable(), name, deviceId, deviceLabel, size: frameSize, frameRate: z.union([z.literal(25), z.literal(30), z.literal(60)]), mirror: z.boolean() }),
  'cameras.delete': z.object({ id }),
  'graphics.save': z.object({ id: id.nullable(), name, kind: z.enum(GRAPHIC_KINDS), config: graphicConfigSchema }),
  'graphics.delete': z.object({ id }),
  'media.rename': z.object({ id, name }),
  /** What the player found on first opening the file. */
  'media.describe': z.object({ id, playable: z.boolean(), durationMs: z.number().int().min(0).nullable(), width: z.number().int().min(0).nullable(), height: z.number().int().min(0).nullable() }),
  'audio.save': z.object({ id: id.nullable(), name, deviceId: deviceId.nullable(), deviceLabel, gainDb, muted: z.boolean(), monitor: z.boolean(), lowCut: z.boolean(), whenShown: z.boolean().default(false), syncMs: z.number().int().min(-300).max(300).default(0) }),
  'audio.delete': z.object({ id }),
  'recordings.list': z.undefined(),
  'recordings.rename': z.object({ id, name }),
} as const;

const path = z.string().min(3).max(1000);
/** Operations only the main process may run, because they carry file names. */
export const internalOperationSchemas = {
  'media.add': z.object({ name, kind: z.enum(['image', 'video', 'audio']), fileName: z.string().regex(/^[a-f0-9-]{36}\.[a-z0-9]{2,5}$/), originalName: z.string().max(300), sizeBytes: z.number().int().min(0) }),
  'media.remove': z.object({ id }),
  'recordings.start': z.object({ name, path, width: z.number().int(), height: z.number().int() }),
  'recordings.finish': z.object({ id, status: z.enum(['complete', 'interrupted']), durationMs: z.number().int().min(0).nullable(), sizeBytes: z.number().int().min(0) }),
  'recordings.remove': z.object({ id }),
  'phones.list': z.undefined(),
  'phones.add': z.object({ name, platform: z.enum(['android', 'iphone', 'other']), secretHash: z.string().regex(/^[a-f0-9]{64}$/) }),
  'phones.seen': z.object({ id }),
  'phones.remove': z.object({ id }),
} as const;

export const productionCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('SET_PREVIEW'), sceneId: id.nullable() }),
  /** Puts the preview on air and brings the previous scene back to preview. */
  z.object({ type: z.literal('TAKE'), kind: z.enum(['cut', 'fade']), durationMs: z.number().int().min(0).max(PRODUCTION_LIMITS.transitionMs) }),
  z.object({ type: z.literal('CLEAR_PROGRAM'), durationMs: z.number().int().min(0).max(PRODUCTION_LIMITS.transitionMs) }),
  z.object({ type: z.literal('SET_GRAPHIC'), graphicId: id, live: z.boolean() }),
  z.object({ type: z.literal('SET_SCRIPTURE_STYLE'), style: z.enum(SCRIPTURE_STYLES) }),
  z.object({ type: z.literal('MEDIA'), mediaId: id, action: z.enum(['play', 'pause', 'restart']) }),
  /** Moving a camera by hand ends following on it. */
  z.object({ type: z.literal('SET_CAMERA_VIEW'), cameraId: id, view: cameraViewSchema }),
  /** Follows the person at this spot in the camera's picture. One camera at a time, to spare the processor. */
  z.object({ type: z.literal('FOLLOW'), cameraId: id, x: z.number().min(0).max(1), y: z.number().min(0).max(1), zoom: z.number().min(1).max(MAX_ZOOM) }),
  /** Loads the detector while the operator is choosing, so that following starts with the click. */
  z.object({ type: z.literal('PREPARE_FOLLOWING'), cameraId: id.nullable() }),
  z.object({ type: z.literal('FOLLOW_ZOOM'), zoom: z.number().min(1).max(MAX_ZOOM) }),
  z.object({ type: z.literal('STOP_FOLLOWING') }),
  z.object({ type: z.literal('START_RECORDING') }),
  z.object({ type: z.literal('STOP_RECORDING') }),
  z.object({ type: z.literal('START_VIRTUAL_CAMERA') }),
  z.object({ type: z.literal('STOP_VIRTUAL_CAMERA') }),
  /** Sent while a page with level meters is open, so inputs are not kept open for nothing. */
  z.object({ type: z.literal('WATCH_AUDIO'), watching: z.boolean() }),
]);
export type ProductionCommand = z.infer<typeof productionCommandSchema>;

/** Changes to phone cameras and the local receiver. */
export const phoneCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('START_PAIRING') }),
  z.object({ type: z.literal('STOP_PAIRING') }),
  z.object({ type: z.literal('SET_ADDRESS'), address: z.string().max(60) }),
  z.object({ type: z.literal('SELECT_CAMERA'), phoneId: id, cameraId: z.string().min(1).max(300) }),
  z.object({ type: z.literal('FORGET'), phoneId: id }),
  z.object({ type: z.literal('CONNECT_USB') }),
]);
export type PhoneCommand = z.infer<typeof phoneCommandSchema>;

const phoneCamera = z.object({ id: z.string().min(1).max(300), label: z.string().max(200), facing: z.enum(['front', 'back', 'other']) });
/** What a phone says about itself. It comes from another device, so it is always checked. */
export const phoneInfoSchema = z.object({
  type: z.literal('info'),
  name: z.string().trim().min(1).max(80),
  platform: z.enum(['android', 'iphone', 'other']),
  app: z.enum(['browser', 'native']),
  cameras: z.array(phoneCamera).max(20),
  cameraId: z.string().max(300).nullable(),
  width: z.number().int().min(0).max(8000),
  height: z.number().int().min(0).max(8000),
  frameRate: z.number().min(0).max(240),
  encodeMs: z.number().min(0).max(10_000).nullable().default(null),
  /** From the camera taking a picture to the phone starting to encode it. */
  captureMs: z.number().min(0).max(1000).default(0),
  /** From the microphone hearing something to the phone sending it. */
  soundMs: z.number().min(0).max(1000).default(0),
  sound: z.enum(['on', 'off', 'blocked']).default('off'),
  problem: z.string().max(300).nullable().default(null),
});
export type PhoneInfo = z.infer<typeof phoneInfoSchema>;
export const phoneMessageSchema = z.discriminatedUnion('type', [phoneInfoSchema, z.object({ type: z.literal('pong'), t: z.number(), clock: z.number() })]);
