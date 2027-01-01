import type { FeedChunk, FeedRequest } from '@studio/shared';
import { onPort } from './ports';

/** Decoding and drawing take about this long, so a picture that is due is started early by as much. */
const LEAD_MS = 25;

/** Decodes one phone's video in this window. Each window decodes for itself, so one crash cannot blank another. */
class PhoneFeed {
  readonly stream: MediaStream;
  users = 0;
  lastChunk = 0;
  private readonly writer: WritableStreamDefaultWriter<VideoFrame>;
  private readonly track: MediaStreamTrackGenerator<VideoFrame>;
  private decoder: VideoDecoder | null = null;
  private codec = '';
  private waitingForKey = true;
  private asked = 0;
  private queue: FeedChunk[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly phoneId: number, private readonly ask: (request: FeedRequest) => void) {
    this.track = new MediaStreamTrackGenerator({ kind: 'video' });
    this.writer = this.track.writable.getWriter();
    this.stream = new MediaStream([this.track]);
  }

  push(chunk: FeedChunk): void {
    this.lastChunk = performance.now();
    this.queue.push(chunk);
    if (this.timer === undefined) this.work();
  }
  /** Pictures wait here, still encoded, until they are due. */
  private work(): void {
    this.timer = undefined;
    while (this.queue.length > 0) {
      const wait = (this.queue[0]!.due ?? 0) - LEAD_MS - Date.now();
      // A wait far beyond anything the receiver asks for means that the computer's clock was changed.
      if (wait > 0 && wait < 2000) { this.timer = setTimeout(() => this.work(), wait); return; }
      this.decode(this.queue.shift()!);
    }
  }
  private decode(chunk: FeedChunk): void {
    if (this.waitingForKey && !chunk.key) { this.askForKey(); return; }
    // Falling behind is worse than skipping: drop to the next key frame rather than build up delay.
    if (this.decoder && this.decoder.decodeQueueSize > 12 && !chunk.key) { this.waitingForKey = true; this.askForKey(); return; }
    if (!this.decoder || this.decoder.state !== 'configured' || (chunk.key && chunk.codec !== this.codec)) this.open(chunk.codec);
    this.waitingForKey = false;
    try { this.decoder?.decode(new EncodedVideoChunk({ type: chunk.key ? 'key' : 'delta', timestamp: chunk.timestamp, data: chunk.data })); } catch { this.fail(); }
  }
  private open(codec: string): void {
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.codec = codec;
    this.decoder = new VideoDecoder({
      output: (frame) => { if (this.track.readyState === 'live') void this.writer.write(frame).catch(() => frame.close()); else frame.close(); },
      error: () => this.fail(),
    });
    this.decoder.configure({ codec, optimizeForLatency: true });
  }
  private fail(): void { this.decoder = null; this.waitingForKey = true; this.askForKey(); }
  private askForKey(): void {
    if (performance.now() - this.asked < 500) return;
    this.asked = performance.now();
    this.ask({ t: 'keyframe', phoneId: this.phoneId });
  }
  close(): void {
    clearTimeout(this.timer);
    this.queue = [];
    if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
    this.track.stop();
  }
}

const feeds = new Map<number, PhoneFeed>();
let port: MessagePort | null = null;
const listeners = new Map<number, (port: MessagePort) => void>();
const send = (request: FeedRequest, transfer: Transferable[] = []): void => port?.postMessage(request, transfer);
function listen(phoneId: number): void {
  if (!port) return;
  const { port1, port2 } = new MessageChannel();
  send({ t: 'listen', phoneId }, [port1]);
  listeners.get(phoneId)?.(port2);
}

onPort('phones', (next) => {
  port?.close();
  port = next;
  port.onmessage = ({ data }: MessageEvent<FeedChunk>) => feeds.get(data.phoneId)?.push(data);
  // The receiver may have been rebuilt, so everything in use is asked for again.
  for (const phoneId of feeds.keys()) send({ t: 'subscribe', phoneId });
  for (const phoneId of listeners.keys()) listen(phoneId);
});

/** Hands over a port that brings this phone's sound, and a new one whenever the receiver is rebuilt. */
export function listenToPhone(phoneId: number, take: (port: MessagePort) => void): () => void {
  listeners.set(phoneId, take);
  listen(phoneId);
  return () => { if (listeners.get(phoneId) === take) listeners.delete(phoneId); };
}

export function openPhone(phoneId: number): { stream: MediaStream; isLive: () => boolean; release: () => void } {
  let feed = feeds.get(phoneId);
  if (!feed) {
    feed = new PhoneFeed(phoneId, send);
    feeds.set(phoneId, feed);
    send({ t: 'subscribe', phoneId });
  }
  const held = feed;
  held.users += 1;
  let released = false;
  return {
    stream: held.stream,
    isLive: () => held.lastChunk > 0 && performance.now() - held.lastChunk < 2000,
    release: () => {
      if (released) return;
      released = true;
      held.users -= 1;
      if (held.users === 0) { feeds.delete(phoneId); held.close(); send({ t: 'unsubscribe', phoneId }); }
    },
  };
}
