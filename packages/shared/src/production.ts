import type { FollowOrder, ProductionLibrary, ProductionState, ProgramFrame, Scene, Transport } from './types';

export const EMPTY_LIBRARY: ProductionLibrary = { scenes: [], cameras: [], graphics: [], media: [], audio: [] };
export const initialProductionState = (): ProductionState => ({
  program: null, preview: null, take: { seq: 0, kind: 'cut', durationMs: 0 }, liveGraphics: [], scriptureStyle: 'full', transports: {}, cameraViews: {}, following: null,
  recording: { status: 'off' }, recordedBytes: 0, virtualCamera: { status: 'off' },
});

export const mediaInScene = (scene: Scene | null | undefined): number[] => (scene?.layers ?? []).flatMap((l) => (l.kind === 'media' && l.visible ? [l.mediaId] : []));
export const camerasInScene = (scene: Scene | null | undefined): number[] => (scene?.layers ?? []).flatMap((l) => (l.kind === 'camera' && l.visible ? [l.cameraId] : []));

export const PICTURE_ASPECT = 16 / 9;
/** The shape of the box a camera is shown in: on air first, then in preview, else the whole screen. */
export function cameraBox(library: ProductionLibrary, { program, preview }: Pick<ProductionState, 'program' | 'preview'>, cameraId: number): FollowOrder['box'] {
  for (const id of [program, preview]) for (const l of library.scenes.find((s) => s.id === id)?.layers ?? []) if (l.kind === 'camera' && l.visible && l.cameraId === cameraId) return { aspect: (l.rect.width / l.rect.height) * PICTURE_ASPECT, fit: l.fit };
  return { aspect: PICTURE_ASPECT, fit: 'cover' };
}

/** Position in milliseconds at `now`. Looping media wraps, and other media stops at its end. */
export function positionAt(transport: Transport | undefined, now: number, durationMs: number | null, loop: boolean): number {
  if (!transport) return 0;
  const position = transport.positionMs + (transport.playing ? Math.max(0, now - transport.at) : 0);
  if (!durationMs) return position;
  return loop ? position % durationMs : Math.min(position, durationMs);
}

export function programFrame(library: ProductionLibrary, state: ProductionState): ProgramFrame {
  const find = (id: number | null): Scene | null => library.scenes.find((s) => s.id === id) ?? null;
  const scene = find(state.program);
  const next = state.preview === state.program ? null : find(state.preview);
  const graphics = state.liveGraphics.flatMap(({ id, since }) => { const g = library.graphics.find((x) => x.id === id); return g ? [{ ...g, since }] : []; });
  const cameraIds = new Set([...camerasInScene(scene), ...camerasInScene(next)]);
  const mediaIds = new Set([...mediaInScene(scene), ...mediaInScene(next), ...graphics.flatMap((g) => (g.config.mediaId ? [g.config.mediaId] : []))]);
  return {
    scene, take: state.take, next, graphics, scriptureStyle: state.scriptureStyle, transports: state.transports, cameraViews: state.cameraViews,
    cameras: library.cameras.filter((c) => cameraIds.has(c.id)),
    media: library.media.filter((m) => mediaIds.has(m.id)),
  };
}

/** Decibels to a linear factor; the bottom of the fader is silence. */
export const gainOf = (db: number): number => (db <= -60 ? 0 : 10 ** (db / 20));
