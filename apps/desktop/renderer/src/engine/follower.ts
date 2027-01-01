import type { Camera, EngineEvent, FollowOrder, Following } from '@studio/shared';
import { watchCamera } from '../media/cameras';
import { aspectOf, spread, type Area } from '../media/framing';
import type { PeopleAnswer, PeopleQuestion } from './people.worker';
import { Operator, Track, personAt } from './track';

/** The detector looks at squares of this many pixels. */
const LOOK_PX = 320;
const LOOK_MS = 200;
const REST_MS = 400;
const STEP_MS = 100;
/** Moves overlap a little, so that a late one does not show as a stop. */
const MOVE_MS = 140;
const LOST_AFTER_S = 1.5;
const FIND_FOR_S = 4;

interface Square { x: number; y: number; side: number }
const now = (): number => performance.now() / 1000;

/** Follows one person with one camera. The detector runs in a worker, so sound and recording are not disturbed. */
export class Follower {
  private order: FollowOrder | null = null;
  private stop: (() => void) | null = null;
  private worker: Worker | null = null;
  constructor(private readonly report: (event: Extract<EngineEvent, { type: 'follow-view' | 'follow-status' }>) => void) {}

  private prepared: { id: number; release: () => void } | null = null;
  /** `prepare` is a camera that someone is about to be chosen in. It is opened, and the detector loaded, beforehand. */
  set(order: FollowOrder | null, prepare: Camera | null): void {
    if (prepare?.id !== this.prepared?.id) {
      const old = this.prepared;
      this.prepared = prepare && { id: prepare.id, release: watchCamera(prepare, () => undefined) };
      old?.release();
      if (prepare) void this.warm().catch(() => undefined); // a problem is reported when following starts
    }
    const before = this.order;
    this.order = order;
    if (order?.seq !== before?.seq) {
      this.stop?.();
      this.stop = order ? this.start(order) : null;
    }
    if (!order && !prepare) { this.worker?.terminate(); this.worker = null; }
  }

  private start(first: FollowOrder): () => void {
    const { seq } = first;
    const video = Object.assign(document.createElement('video'), { muted: true, autoplay: true, playsInline: true });
    const operator = new Operator(first.view);
    let track: Track | null = null;
    let ended = false;
    let live = false;
    let status: Following['status'] = 'finding';
    const say = (next: Following['status'], message?: string): void => { if (ended || next === status) return; status = next; this.report({ type: 'follow-status', seq, status, ...(message ? { message } : {}) }); };
    const unwatch = watchCamera(first.camera, (signal) => {
      live = signal.status === 'live';
      if (signal.status === 'live' && video.srcObject !== signal.stream) { video.srcObject = signal.stream; void video.play().catch(() => undefined); }
    });

    const look = async ({ x, y, side }: Square): Promise<Area[]> => {
      const [width, height] = [video.videoWidth, video.videoHeight];
      const left = x * width - side / 2;
      const top = y * height - side / 2;
      const picture = await createImageBitmap(video, left, top, side, side, { resizeWidth: LOOK_PX, resizeHeight: LOOK_PX });
      const people = await this.ask(picture);
      return people.map((p) => ({ x: (left + p.x * side) / width, y: (top + p.y * side) / height, width: (p.width * side) / width, height: (p.height * side) / height }));
    };
    const find = async (): Promise<Area | null> => {
      const [width, height] = [video.videoWidth, video.videoHeight];
      const at = { x: first.x, y: first.y };
      // The whole picture first. Someone far away is too small in it, so then closer round the spot.
      for (const square of [{ x: 0.5, y: 0.5, side: Math.max(width, height) }, { ...at, side: Math.min(width, height) }, { ...at, side: Math.min(width, height) / 2 }]) {
        const person = personAt(await look(square), first.x, first.y);
        if (person) return person;
      }
      return null;
    };
    let began = 0;
    const watch = async (): Promise<void> => {
      await this.warm();
      while (!ended) {
        const from = now();
        if (live && video.videoWidth) {
          began ||= from;
          if (!track) {
            const person = await find();
            if (person) { track = new Track(person, from); say('on'); } else if (now() - began > FIND_FOR_S) say('lost');
          } else {
            const { x, y, width, height } = track.expected(from);
            const [w, h] = [video.videoWidth, video.videoHeight];
            const away = from - track.seenAt > 1 ? 1.6 : 1;
            const side = Math.min(Math.max(w, h), Math.max(0.3 * Math.min(w, h), 2.2 * away * Math.max(width * w, height * h)));
            if (track.update(await look({ x: x + width / 2, y: y + height / 2, side }), from)) say('on');
          }
        }
        if (track && now() - track.seenAt > LOST_AFTER_S) say('lost');
        // A slow computer looks less often instead of using all of its processor.
        const spent = (now() - from) * 1000;
        await new Promise((resolve) => setTimeout(resolve, Math.max(LOOK_MS - spent, Math.min(REST_MS, spent))));
      }
    };
    watch().catch((error: unknown) => { console.warn('[follow]', error); say('error', 'Following a person could not start on this computer.'); });

    let last = now();
    let sent = '';
    const timer = setInterval(() => {
      const t = now();
      const seconds = Math.min(0.25, t - last);
      last = t;
      const order = this.order;
      if (!order || !video.videoWidth) return;
      const size = spread(aspectOf(video.videoWidth, video.videoHeight), order.box.aspect, order.box.fit);
      const seen = track && t - track.seenAt < LOST_AFTER_S;
      const view = operator.step(seen ? track!.ahead(t) : null, track ? order.zoom : first.view.zoom, size, seconds);
      const rounded = { zoom: Number(view.zoom.toFixed(4)), x: Number(view.x.toFixed(5)), y: Number(view.y.toFixed(5)) };
      const key = JSON.stringify(rounded);
      if (key === sent) return;
      sent = key;
      this.report({ type: 'follow-view', seq, view: { ...rounded, ms: MOVE_MS, steady: true } });
    }, STEP_MS);
    return () => { ended = true; clearInterval(timer); unwatch(); video.srcObject = null; };
  }

  private async warm(): Promise<void> { await this.ask(await createImageBitmap(new ImageData(LOOK_PX, LOOK_PX))); }
  private question = 0;
  private ask(picture: ImageBitmap): Promise<Area[]> {
    const worker = (this.worker ??= new Worker(new URL('./people.worker.ts', import.meta.url), { type: 'module' }));
    const id = ++this.question;
    return new Promise((resolve, reject) => {
      const done = new AbortController();
      worker.addEventListener('message', ({ data }: MessageEvent<PeopleAnswer>) => {
        if (data.id !== id) return;
        done.abort();
        if (data.people) resolve(data.people); else reject(new Error(data.problem ?? 'The detector failed'));
      }, { signal: done.signal });
      worker.addEventListener('error', (e) => { done.abort(); reject(new Error(e.message)); }, { signal: done.signal });
      worker.postMessage({ id, picture } satisfies PeopleQuestion, [picture]);
    });
  }
}
