import type { CameraView } from '@studio/shared';
import { settle, shownArea, type Area, type Spread } from '../media/framing';

/** Everything here is in shares of the whole picture, and times are in seconds. */
const middle = (a: Area): { x: number; y: number } => ({ x: a.x + a.width / 2, y: a.y + a.height / 2 });
/** How far apart two boxes are, counted in sizes of the first. */
const apart = (a: Area, b: Area): number => { const [p, q] = [middle(a), middle(b)]; return Math.hypot((p.x - q.x) / a.width, (p.y - q.y) / a.height); };

/** The person at a spot: the smallest box around it, or else one close beside it. */
export function personAt(people: readonly Area[], x: number, y: number): Area | null {
  const around = people.filter((p) => x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height).toSorted((a, b) => a.width * a.height - b.width * b.height)[0];
  if (around) return around;
  const spot = (p: Area): number => Math.hypot((p.x + p.width / 2 - x) / p.width, (p.y + p.height / 2 - y) / p.height);
  const near = people.toSorted((a, b) => spot(a) - spot(b))[0];
  return near && spot(near) < 1 ? near : null;
}

/** One person from picture to picture. The next box is the one nearest to where they should be by now. */
export class Track {
  private speed = { x: 0, y: 0 };
  constructor(public box: Area, public seenAt: number) {}

  expected(now: number): Area {
    const ahead = Math.min(0.5, now - this.seenAt);
    return { ...this.box, x: this.box.x + this.speed.x * ahead, y: this.box.y + this.speed.y * ahead };
  }
  /** Where to point the camera: a little ahead of someone who is walking. */
  ahead(now: number): Area { const e = this.expected(now); return { ...e, x: e.x + this.speed.x * 0.3 }; }

  update(people: readonly Area[], now: number): boolean {
    const expected = this.expected(now);
    const missing = now - this.seenAt;
    // Someone out of sight can come back a little further away, but not across the room: that would be someone else.
    const reach = Math.min(2, 0.7 + missing * 0.5);
    const cost = (p: Area): number => apart(expected, p) + Math.abs(Math.log(p.height / expected.height)) * 0.5;
    const found = people.filter((p) => apart(expected, p) < reach && p.height > expected.height * 0.5 && p.height < expected.height * 2).toSorted((a, b) => cost(a) - cost(b))[0];
    if (!found) return false;
    const [from, to] = [middle(this.box), middle(found)];
    const mix = missing > 1 ? 0 : 0.35;
    if (missing > 0.01) this.speed = { x: this.speed.x * (1 - mix) * (missing > 1 ? 0 : 1) + ((to.x - from.x) / missing) * mix, y: this.speed.y * (1 - mix) * (missing > 1 ? 0 : 1) + ((to.y - from.y) / missing) * mix };
    // The size is smoothed, because a raised arm must not move the camera.
    const blend = (a: number, b: number): number => a + (b - a) * 0.4;
    const [width, height] = [blend(this.box.width, found.width), blend(this.box.height, found.height)];
    this.box = { x: to.x - width / 2, y: found.y, width, height };
    this.seenAt = now;
    return true;
  }
}

/** The middle of the view that frames a person: all of them if they fit, otherwise from the head down. */
export function aimAt(person: Area, shownHeight: number): { x: number; y: number } {
  const { x, y } = middle(person);
  return { x, y: person.height * 1.1 <= shownHeight ? y : person.y - shownHeight * 0.1 + shownHeight / 2 };
}

/** Moves the view the way a calm camera operator would: still for small movements, and never with a jerk. */
export class Operator {
  private readonly speed = { zoom: 0, x: 0, y: 0 };
  private readonly moving = { x: false, y: false };
  constructor(private view: { zoom: number; x: number; y: number }) {}

  /** `person` is null while nobody is seen; the view then comes to rest where it is. */
  step(person: Area | null, zoom: number, size: Spread, seconds: number): { zoom: number; x: number; y: number } {
    const shown = shownArea({ ...this.view, ms: 0 }, size);
    const aim = person ? settle({ ...aimAt(person, Math.min(1, 1 / (zoom * size.y))), zoom, ms: 0 } satisfies CameraView, size) : null;
    const next = { ...this.view };
    const spring = (key: 'zoom' | 'x' | 'y', target: number, stiff: number): void => {
      // Critically damped: it arrives without swinging past.
      const push = stiff * stiff * (target - next[key]) - 2 * stiff * this.speed[key];
      this.speed[key] += push * seconds;
      next[key] += this.speed[key] * seconds;
    };
    for (const [key, share] of [['x', shown.width], ['y', shown.height]] as const) {
      const off = aim ? Math.abs(aim[key] - this.view[key]) : 0;
      if (!aim) this.moving[key] = false;
      else if (off > share * 0.08) this.moving[key] = true;
      else if (off < share * 0.015) this.moving[key] = false;
      if (this.moving[key] && aim) spring(key, aim[key], 3);
      else { this.speed[key] *= Math.max(0, 1 - 6 * seconds); next[key] += this.speed[key] * seconds; }
    }
    spring('zoom', zoom, 3);
    const { x, y, zoom: z } = settle({ ...next, ms: 0 }, size);
    this.view = { x, y, zoom: z };
    return this.view;
  }
}
