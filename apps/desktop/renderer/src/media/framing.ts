import { MAX_ZOOM, type CameraView } from '@studio/shared';

export interface Spread { x: number; y: number }
export interface Area { x: number; y: number; width: number; height: number }

export const aspectOf = (width: number, height: number): number => width / height;
const between = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));

/** The size of a picture compared with the box it is shown in, before zooming. Above 1 its edges are trimmed. */
export function spread(picture: number, box: number, fit: 'cover' | 'contain'): Spread {
  const ratio = picture / box;
  return fit === 'cover' ? { x: Math.max(1, ratio), y: Math.max(1, 1 / ratio) } : { x: Math.min(1, ratio), y: Math.min(1, 1 / ratio) };
}

/** Keeps the view inside the picture, so no empty edge is ever shown. */
export function settle(view: CameraView, size: Spread): CameraView {
  const zoom = between(view.zoom, 1, MAX_ZOOM);
  const middle = (at: number, share: number): number => { const half = Math.min(0.5, 0.5 / (zoom * share)); return between(at, half, 1 - half); };
  return { ...view, zoom, x: middle(view.x, size.x), y: middle(view.y, size.y) };
}

/** The part of the picture that is shown, as shares of the whole picture. */
export function shownArea(view: CameraView, size: Spread): Area {
  const { zoom, x, y } = settle(view, size);
  const [width, height] = [Math.min(1, 1 / (zoom * size.x)), Math.min(1, 1 / (zoom * size.y))];
  return { x: x - width / 2, y: y - height / 2, width, height };
}

/** The closest view that still shows all of an area. */
export const viewOf = (area: Area, size: Spread, ms: number): CameraView => settle({
  zoom: Math.min(1 / (Math.max(area.width, 0.001) * size.x), 1 / (Math.max(area.height, 0.001) * size.y)), x: area.x + area.width / 2, y: area.y + area.height / 2, ms,
}, size);

/** Percentages are of the picture itself, so the same transform suits every size of window. */
export function transformFor(view: CameraView, size: Spread, mirror: boolean): string {
  const { zoom, x, y } = settle(view, size);
  const across = (0.5 - x) * zoom * 100 * (mirror ? -1 : 1);
  return `translate(${across}%, ${(0.5 - y) * zoom * 100}%) scale(${mirror ? -zoom : zoom}, ${zoom})`;
}
