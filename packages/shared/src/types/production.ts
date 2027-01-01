import type { CameraView, GraphicConfig, GraphicKind, Layer, ScriptureStyle } from '../validation/production';

export interface Scene { id: number; name: string; layers: Layer[] }
export interface Camera { id: number; name: string; deviceId: string; deviceLabel: string; size: '640x480' | '1280x720' | '1920x1080'; frameRate: 25 | 30 | 60; mirror: boolean }
export interface Graphic { id: number; name: string; kind: GraphicKind; config: GraphicConfig }
export interface MediaItem {
  id: number; name: string; kind: 'image' | 'video' | 'audio'; fileName: string; originalName: string; sizeBytes: number;
  /** Null until the file has been opened once by the player. */
  playable: boolean | null; durationMs: number | null; width: number | null; height: number | null; createdAt: string;
}
/** `media` is the built-in channel for sound from the media library; it has no device. */
export interface AudioChannel {
  id: number; kind: 'input' | 'media'; name: string; deviceId: string | null; deviceLabel: string; gainDb: number; muted: boolean; monitor: boolean; lowCut: boolean;
  /** Phones only: heard only while the phone's camera is in the scene on air. */
  whenShown: boolean;
  /** Phones only: a correction by ear. Above zero the sound comes later, below zero the picture does. */
  syncMs: number;
}
export interface ProductionLibrary { scenes: Scene[]; cameras: Camera[]; graphics: Graphic[]; media: MediaItem[]; audio: AudioChannel[] }
export interface Recording { id: number; name: string; path: string; startedAt: string; durationMs: number | null; sizeBytes: number; width: number; height: number; status: 'recording' | 'complete' | 'interrupted' }

/** Where a piece of media is in time. Every window works out the position from the same clock. */
export interface Transport { playing: boolean; positionMs: number; at: number }
export interface Take { seq: number; kind: 'cut' | 'fade'; durationMs: number }
export type Activity = { status: 'off' | 'starting' | 'stopping' } | { status: 'on'; since: number } | { status: 'error'; message: string };

/** The person a camera follows. `x` and `y` are where the operator clicked. */
export interface Following { seq: number; cameraId: number; x: number; y: number; zoom: number; status: 'finding' | 'on' | 'lost' | 'error'; message?: string }
/** What the engine needs to follow someone. `box` is the shape the camera is shown in. */
export interface FollowOrder { seq: number; camera: Camera; x: number; y: number; zoom: number; view: CameraView; box: { aspect: number; fit: 'cover' | 'contain' } }

export interface ProductionState {
  program: number | null;
  preview: number | null;
  take: Take;
  liveGraphics: Array<{ id: number; since: number }>;
  scriptureStyle: ScriptureStyle;
  transports: Record<number, Transport>;
  /** Cameras that are zoomed or moved, by camera id. */
  cameraViews: Record<number, CameraView>;
  following: Following | null;
  recording: Activity;
  recordedBytes: number;
  virtualCamera: Activity;
}

/** Everything a window needs to draw the programme, with nothing left to look up. */
export interface ProgramFrame {
  scene: Scene | null;
  take: Take;
  cameras: Camera[];
  cameraViews: Record<number, CameraView>;
  /** The preview scene. Windows prepare it unseen, so taking it is immediate. */
  next: Scene | null;
  media: MediaItem[];
  transports: Record<number, Transport>;
  graphics: Array<Graphic & { since: number }>;
  scriptureStyle: ScriptureStyle;
}

export interface Level { peak: number; rms: number }
export interface AudioLevels { channels: Record<number, Level>; master: Level; problems: Record<number, string> }

export type EngineCommand =
  | { type: 'frame'; frame: import('./index').OutputFrame }
  | { type: 'audio'; channels: AudioChannel[]; masterGainDb: number; soundDelayMs: number; monitorDeviceId: string | null }
  | { type: 'video'; active: boolean }
  | { type: 'record'; width: number; height: number }
  | { type: 'record-stop' }
  | { type: 'follow'; order: FollowOrder | null; prepare: Camera | null }
  | { type: 'camera-start' }
  | { type: 'camera-stop' };
export type EngineEvent =
  | { type: 'follow-view'; seq: number; view: CameraView }
  | { type: 'follow-status'; seq: number; status: Following['status']; message?: string }
  | { type: 'levels'; levels: AudioLevels }
  | { type: 'recording' }
  | { type: 'recorded'; durationMs: number }
  | { type: 'record-failed'; message: string }
  | { type: 'camera-failed'; message: string };

/** A camera whose device id starts with this is a paired phone, not a device in Windows. */
export const PHONE_PREFIX = 'phone:';
export const phoneIdOf = (deviceId: string): number | null => (deviceId.startsWith(PHONE_PREFIX) ? Number(deviceId.slice(PHONE_PREFIX.length)) : null);

export type Platform = 'android' | 'iphone' | 'other';
export interface PairedPhone { id: number; name: string; platform: Platform; secretHash: string; lastSeen: string | null }
export interface PhoneStatus {
  id: number;
  status: 'offline' | 'connecting' | 'connected' | 'reconnecting';
  connection: 'wifi' | 'usb' | null;
  app: 'browser' | 'native' | null;
  cameras: Array<{ id: string; label: string; facing: 'front' | 'back' | 'other' }>;
  cameraId: string | null;
  width: number; height: number; frameRate: number;
  /** Encoding on the phone plus the journey here. An estimate, because the two clocks differ. */
  latencyMs: number | null;
  bitrateKbps: number; lossPercent: number;
  quality: 'good' | 'fair' | 'poor' | null;
  sound: 'on' | 'off' | 'blocked' | null;
  /** How long picture and sound are held so that they play together. Null while there is no sound. */
  heldMs: number | null;
  problem: string | null;
}
export interface PhonesState {
  service: { status: 'off' | 'starting' | 'on' } | { status: 'error'; message: string };
  addresses: Array<{ address: string; label: string }>;
  address: string | null;
  port: number;
  pairing: { url: string; expiresAt: number } | null;
  phones: Array<Omit<PairedPhone, 'secretHash'> & PhoneStatus>;
  usb: { available: boolean; message: string | null };
}
/** Sent to a phone over its data channel or cable. */
export type PhoneControl =
  | { type: 'configure'; cameraId?: string; width?: number; height?: number; frameRate?: number }
  | { type: 'ping'; t: number }
  | { type: 'keyframe' }
  | { type: 'forgotten' };
/** The timing correction is for the receiver itself and is not passed on to the phone. */
export type ReceiverControl = PhoneControl | { type: 'sync'; ms: number };

/** Messages on the port between the phone server and the receiver page. */
export type ServerToReceiver =
  | { t: 'offer'; request: number; phoneId: number; sdp: string; info: unknown }
  | { t: 'usb-open'; phoneId: number }
  | { t: 'usb-frame'; phoneId: number; key: boolean; timestamp: number; data: ArrayBuffer }
  | { t: 'usb-sound'; phoneId: number; data: ArrayBuffer }
  | { t: 'usb-text'; phoneId: number; text: string }
  | { t: 'usb-close'; phoneId: number };
export type ReceiverToServer = { t: 'answer'; request: number; sdp: string | null } | { t: 'usb-send'; phoneId: number; text: string };
/** Messages on the port between the receiver page and each page that shows cameras. */
/** `listen` carries a port of its own, which takes the sound straight to the audio thread. */
export type FeedRequest = { t: 'subscribe' | 'unsubscribe' | 'keyframe' | 'listen'; phoneId: number };
/** `due` is when to show the picture, on the clock that all pages share. Null means at once. */
export interface FeedChunk { t: 'chunk'; phoneId: number; key: boolean; timestamp: number; codec: string; due: number | null; data: ArrayBuffer }
/** A few milliseconds of a phone's microphone. `start` counts samples from the start of the stream. */
export interface SoundPacket { stream: number; rate: number; start: number; samples: Int16Array<ArrayBuffer> }
export interface TimedSound extends SoundPacket { due: number }
