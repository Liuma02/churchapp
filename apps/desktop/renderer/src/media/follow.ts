import { positionAt, type Transport } from '@studio/shared';

interface Limits { /** Differences above this are jumped, below it they are made up by playing slightly faster or slower. */ jump: number; nudge: number }
export const PICTURE: Limits = { jump: 0.8, nudge: 0.25 };
export const SOUND: Limits = { jump: 0.12, nudge: 0.04 };
const CLOSE_ENOUGH = 0.02;

/** How long this element's last jump took, so the next one lands where the clock will be by then. */
const jumps = new WeakMap<HTMLMediaElement, number>();

export function correction(error: number, limits: Limits): { jump: boolean; rate: number } {
  if (Math.abs(error) > limits.jump) return { jump: true, rate: 1 };
  if (Math.abs(error) < CLOSE_ENOUGH) return { jump: false, rate: 1 };
  return { jump: false, rate: 1 + Math.max(-limits.nudge, Math.min(limits.nudge, error)) };
}

/** Keeps a video or sound on the shared clock. Called several times a second. */
export function follow(element: HTMLMediaElement, transport: Transport, loop: boolean, limits: Limits): void {
  if (element.readyState < 1 || element.seeking) return;
  const duration = Number.isFinite(element.duration) ? element.duration : null;
  const target = positionAt(transport, Date.now(), duration === null ? null : duration * 1000, loop) / 1000;
  const jump = (to: number): void => {
    const began = performance.now();
    element.addEventListener('seeked', () => jumps.set(element, (performance.now() - began) / 1000), { once: true });
    element.currentTime = to;
  };
  if (!transport.playing || (duration !== null && !loop && target >= duration)) {
    if (!element.paused) element.pause();
    if (Math.abs(element.currentTime - target) > 0.05) jump(target);
    return;
  }
  let error = target - element.currentTime;
  // At the seam of a loop, the end and the start are next to each other.
  if (loop && duration !== null) error -= Math.round(error / duration) * duration;
  const { jump: far, rate } = correction(error, limits);
  if (far) { const ahead = target + Math.min(1.5, jumps.get(element) ?? 0.1); jump(loop && duration !== null ? ahead % duration : ahead); }
  if (element.playbackRate !== rate) element.playbackRate = rate;
  if (element.paused) void element.play().catch(() => undefined);
}
