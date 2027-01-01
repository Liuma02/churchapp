import { readFileSync } from 'node:fs';
import { EMPTY_LIBRARY, gainOf, graphicConfigSchema, positionAt, programFrame, initialProductionState, themeSchema, type ProductionLibrary, type Scene } from '@studio/shared';
import { describe, expect, it } from 'vitest';
import { ProductionController } from '../../apps/desktop/electron/services/production';
import { parseRange } from '../../apps/desktop/electron/services/range';
import { correction, PICTURE, SOUND } from '../../apps/desktop/renderer/src/media/follow';
import { h264Codec } from '../../apps/desktop/renderer/src/media/h264';
import { i420ToNv12 } from '../../apps/desktop/renderer/src/engine/nv12';
import { changeRect } from '../../apps/desktop/renderer/src/components/RectEditor';
import { Operator, Track, personAt } from '../../apps/desktop/renderer/src/engine/track';
import { keep } from '../../apps/desktop/renderer/src/media/keep';
import { shownArea, spread, viewOf } from '../../apps/desktop/renderer/src/media/framing';

const layer = { rect: { x: 0, y: 0, width: 100, height: 100 }, opacity: 1, visible: true };
const film = (id: number, mediaId: number, loop = false): Scene => ({ id, name: `Film ${id}`, layers: [{ ...layer, id: 'a', kind: 'media', mediaId, fit: 'cover', loop, sound: true }] });
const media = (id: number): ProductionLibrary['media'][number] => ({ id, name: `M${id}`, kind: 'video', fileName: 'x.mp4', originalName: 'x.mp4', sizeBytes: 1, playable: true, durationMs: 10_000, width: 1, height: 1, createdAt: '' });
const library: ProductionLibrary = { ...EMPTY_LIBRARY, scenes: [film(1, 1), film(2, 1), film(3, 2, true), { id: 4, name: 'Empty', layers: [] }], media: [media(1), media(2)], graphics: [1, 2].map((id) => ({ id, name: `G${id}`, kind: 'title', config: graphicConfigSchema.parse({}) })) };

function setup(): { c: ProductionController; clock: { now: number } } {
  const clock = { now: 1000 };
  const c = new ProductionController(() => clock.now);
  c.setLibrary(library);
  return { c, clock };
}

describe('production controller', () => {
  it('takes the preview and brings the old scene back to preview', () => {
    const { c } = setup();
    c.handle({ type: 'SET_PREVIEW', sceneId: 1 });
    c.handle({ type: 'TAKE', kind: 'fade', durationMs: 400 });
    c.handle({ type: 'SET_PREVIEW', sceneId: 4 });
    c.handle({ type: 'TAKE', kind: 'cut', durationMs: 400 });
    expect(c.state).toMatchObject({ program: 4, preview: 1, take: { seq: 2, kind: 'cut', durationMs: 0 }, transports: {} });
  });
  it('ignores a take with nothing new, and scenes that do not exist', () => {
    const { c } = setup();
    c.handle({ type: 'TAKE', kind: 'cut', durationMs: 0 });
    c.handle({ type: 'SET_PREVIEW', sceneId: 99 });
    expect(c.state).toMatchObject({ program: null, preview: null, take: { seq: 0 } });
  });
  it('plays shared media on through a change and starts new media at its beginning', () => {
    const { c, clock } = setup();
    c.handle({ type: 'SET_PREVIEW', sceneId: 1 }); c.handle({ type: 'TAKE', kind: 'cut', durationMs: 0 });
    clock.now = 4000;
    c.handle({ type: 'SET_PREVIEW', sceneId: 2 }); c.handle({ type: 'TAKE', kind: 'cut', durationMs: 0 });
    expect(c.state.transports).toEqual({ 1: { playing: true, positionMs: 0, at: 1000 } });
    c.handle({ type: 'SET_PREVIEW', sceneId: 3 }); c.handle({ type: 'TAKE', kind: 'cut', durationMs: 0 });
    expect(c.state.transports).toEqual({ 2: { playing: true, positionMs: 0, at: 4000 } });
  });
  it('pauses, resumes and restarts from the right place', () => {
    const { c, clock } = setup();
    c.handle({ type: 'SET_PREVIEW', sceneId: 1 }); c.handle({ type: 'TAKE', kind: 'cut', durationMs: 0 });
    clock.now = 3500; c.handle({ type: 'MEDIA', mediaId: 1, action: 'pause' });
    expect(c.state.transports[1]).toEqual({ playing: false, positionMs: 2500, at: 3500 });
    clock.now = 9000; c.handle({ type: 'MEDIA', mediaId: 1, action: 'play' });
    expect(c.state.transports[1]).toEqual({ playing: true, positionMs: 2500, at: 9000 });
    c.handle({ type: 'MEDIA', mediaId: 1, action: 'restart' });
    expect(c.state.transports[1]!.positionMs).toBe(0);
    c.handle({ type: 'MEDIA', mediaId: 2, action: 'play' });
    expect(c.state.transports[2]).toBeUndefined();
  });
  it('clears what is deleted while it is on air', () => {
    const { c } = setup();
    c.handle({ type: 'SET_PREVIEW', sceneId: 1 }); c.handle({ type: 'TAKE', kind: 'cut', durationMs: 0 });
    c.handle({ type: 'SET_GRAPHIC', graphicId: 1, live: true }); c.handle({ type: 'SET_GRAPHIC', graphicId: 2, live: true });
    c.setLibrary({ ...library, scenes: library.scenes.slice(1), graphics: library.graphics.slice(1) });
    expect(c.state).toMatchObject({ program: null, take: { seq: 2 }, transports: {} });
    expect(c.state.liveGraphics.map((g) => g.id)).toEqual([2]);
  });
  it('sends windows only what the two scenes need', () => {
    const frame = programFrame(library, { ...initialProductionState(), program: 1, preview: 4 });
    expect(frame.media.map((m) => m.id)).toEqual([1]);
    expect(frame.next?.id).toBe(4);
  });
});

describe('media time', () => {
  const t = { playing: true, positionMs: 500, at: 1000 };
  it('stops at the end, or wraps when looping', () => {
    expect(positionAt(t, 3000, 10_000, false)).toBe(2500);
    expect(positionAt(t, 30_000, 10_000, false)).toBe(10_000);
    expect(positionAt(t, 30_000, 10_000, true)).toBe(9500);
    expect(positionAt({ ...t, playing: false }, 30_000, 10_000, false)).toBe(500);
    expect(positionAt(undefined, 0, null, false)).toBe(0);
  });
  it('makes up small differences by speed and large ones by jumping', () => {
    expect(correction(0.01, PICTURE)).toEqual({ jump: false, rate: 1 });
    expect(correction(0.1, PICTURE)).toEqual({ jump: false, rate: 1.1 });
    expect(correction(-0.5, PICTURE)).toEqual({ jump: false, rate: 0.75 });
    expect(correction(0.9, PICTURE).jump).toBe(true);
    expect(correction(0.1, SOUND)).toEqual({ jump: false, rate: 1.04 });
    expect(correction(-0.2, SOUND).jump).toBe(true);
  });
  it('turns decibels into gain, with silence at the bottom', () => {
    expect(gainOf(0)).toBe(1);
    expect(gainOf(-6)).toBeCloseTo(0.501, 3);
    expect(gainOf(-60)).toBe(0);
  });
});

describe('byte ranges', () => {
  it.each([
    [null, undefined], ['bytes=0-99', { start: 0, end: 99 }], ['bytes=900-', { start: 900, end: 999 }], ['bytes=-100', { start: 900, end: 999 }], ['bytes=-5000', { start: 0, end: 999 }],
    ['bytes=0-5000', { start: 0, end: 999 }], ['bytes=1000-', null], ['bytes=9-3', null], ['bytes=-', null], ['bytes=0-1,5-6', null], ['lines=0-1', null],
  ])('%s', (header, expected) => expect(parseRange(header, 1000)).toEqual(expected));
});

describe('boxes on the picture', () => {
  const box = { x: 10, y: 10, width: 30, height: 20 };
  it('moves, and snaps to edges and centres', () => {
    expect(changeRect(box, 'move', 5, 7)).toEqual({ ...box, x: 15, y: 17 });
    expect(changeRect(box, 'move', -9.5, 0)).toMatchObject({ x: 0 });
    expect(changeRect(box, 'move', 25.5, 0)).toMatchObject({ x: 35 }); // centre on 50
    expect(changeRect(box, 'move', -9.5, 0, false)).toMatchObject({ x: 0.5 });
  });
  it('resizes from any side without turning inside out', () => {
    expect(changeRect(box, 'se', 10, 10)).toEqual({ x: 10, y: 10, width: 40, height: 30 });
    expect(changeRect(box, 'nw', 100, 100)).toEqual({ x: 35, y: 25, width: 5, height: 5 });
  });
});

describe('video formats', () => {
  it('reads the H.264 profile from the stream', () => {
    expect(h264Codec(Uint8Array.from([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 9]))).toBe('avc1.42e01f');
    expect(h264Codec(Uint8Array.from([0, 0, 1, 0x65, 1, 2, 3, 4]))).toBeNull();
  });
  it('converts pictures for the virtual camera, leaving out row padding', () => {
    const y = [1, 2, 3, 4, 0, 5, 6, 7, 8, 0]; // four wide, five apart
    const source = Uint8Array.from([...y, 11, 12, 0, 21, 22, 0]);
    expect([...i420ToNv12(source, [{ offset: 0, stride: 5 }, { offset: 10, stride: 3 }, { offset: 13, stride: 3 }], 4, 2)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 11, 21, 12, 22]);
  });
});

it('themes made in version 0.1 still load', () => {
  // Classic Church was written before designs, pictures and text areas existed.
  const old = JSON.parse(readFileSync('resources/themes/classic-church.json', 'utf8')) as Record<string, unknown>;
  expect(old).not.toHaveProperty('design');
  expect(themeSchema.parse(old)).toMatchObject({ id: 'classic-church', design: 'plain' });
});

describe('camera zoom', () => {
  it('fits an area of an upright phone picture into a wide box, inside its edges', () => {
    const size = spread(9 / 16, 16 / 9, 'cover');
    const all = shownArea({ zoom: 1, x: 0.5, y: 0, ms: 0 }, size);
    expect(all).toMatchObject({ x: 0, y: 0, width: 1 });
    expect(all.height).toBeCloseTo(81 / 256, 5);
    const area = shownArea(viewOf({ x: 0.5, y: 0.6, width: 0.4, height: 0.05 }, size, 0), size);
    expect([area.x, area.width]).toEqual([expect.closeTo(0.5, 5), expect.closeTo(0.4, 5)]);
    expect(area.y + area.height / 2).toBeCloseTo(0.625, 5);
  });
});

describe('following a person', () => {
  const person = (x: number, y = 0.3) => ({ x: x - 0.05, y, width: 0.1, height: 0.4 });
  it('picks the person at the spot that was clicked', () => {
    expect(personAt([person(0.2), person(0.6)], 0.61, 0.5)).toEqual(person(0.6));
    expect(personAt([person(0.2)], 0.9, 0.5)).toBeNull();
  });
  it('stays with the same person when another stands nearby, and does not jump to a stranger', () => {
    const track = new Track(person(0.3), 0);
    for (let i = 1; i <= 20; i += 1) expect(track.update([person(0.5), person(0.3 - i * 0.005)], i * 0.2)).toBe(true);
    expect(track.box.x + 0.05).toBeCloseTo(0.2, 2);
    expect(track.update([person(0.8)], 6)).toBe(false);
  });
  it('keeps a walking person in view, moves smoothly, and ignores small movements', () => {
    const size = spread(16 / 9, 16 / 9, 'cover');
    const operator = new Operator({ zoom: 1, x: 0.5, y: 0.5 });
    for (let i = 0; i < 40; i += 1) operator.step(person(0.3), 2, size, 0.1);
    let view = operator.step(person(0.3), 2, size, 0.1);
    expect(view.x).toBeCloseTo(0.3, 1);
    expect(view.zoom).toBeCloseTo(2, 2);
    const rest = operator.step(person(0.3), 2, size, 0.1).x;
    for (let i = 0; i < 20; i += 1) view = operator.step(person(0.3 + (i % 2) * 0.01), 2, size, 0.1);
    expect(Math.abs(view.x - rest)).toBeLessThan(0.005);
    const track = new Track(person(0.3), 0);
    let [before, speed] = [view.x, 0];
    for (let i = 1; i <= 50; i += 1) {
      const at = 0.3 + i * 0.008; // across the picture in about 12 seconds
      if (i % 2 === 0) track.update([person(at)], i * 0.1);
      view = operator.step(track.ahead(i * 0.1), 2, size, 0.1);
      expect(Math.abs(view.x - at)).toBeLessThan(0.17); // the view is 0.5 wide
      expect(Math.abs(view.x - before - speed)).toBeLessThan(0.006);
      [before, speed] = [view.x, view.x - before];
    }
  });
  it('ends when the operator moves the camera, and ignores late reports', () => {
    const { c } = setup();
    c.setLibrary({ ...library, cameras: [{ id: 5, name: 'C', deviceId: 'd', deviceLabel: '', size: '1280x720', frameRate: 30, mirror: false }] });
    c.handle({ type: 'FOLLOW', cameraId: 5, x: 0.4, y: 0.5, zoom: 2 });
    const { seq } = c.state.following!;
    c.onFollow({ type: 'follow-view', seq, view: { zoom: 2, x: 0.4, y: 0.5, ms: 100 } });
    expect(c.followOrder()).toMatchObject({ seq, zoom: 2, view: { x: 0.4 } });
    c.handle({ type: 'SET_CAMERA_VIEW', cameraId: 5, view: { zoom: 1, x: 0.5, y: 0.5, ms: 0 } });
    c.onFollow({ type: 'follow-view', seq, view: { zoom: 2, x: 0.9, y: 0.5, ms: 100 } });
    expect(c.state).toMatchObject({ following: null, cameraViews: { 5: { zoom: 1, x: 0.5 } } });
  });
  it('keeps what did not change in a new copy', () => {
    const old = { a: { b: [1, 2] }, c: 1 };
    const next = keep(old, { a: { b: [1, 2] }, c: 2 });
    expect(next).toEqual({ a: { b: [1, 2] }, c: 2 });
    expect(next.a).toBe(old.a);
    expect(keep(old, structuredClone(old))).toBe(old);
    expect(keep({ a: 1, b: undefined }, { a: 1 })).toEqual({ a: 1 });
  });
});
