import type { TimedSound } from '@studio/shared';
import { SoundBuffer } from '../media/soundBuffer';

declare const currentTime: number;
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort }

/** Plays one phone's microphone. Its packets come straight from the receiver page, so a busy engine page cannot delay them. */
class PhoneSound extends AudioWorkletProcessor {
  private readonly buffer = new SoundBuffer();
  private source: MessagePort | null = null;
  private clock: number | null = null;
  private heard = 0;
  private reported = 0;
  private closed = false;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<MessagePort | null>) => {
      this.source?.close();
      this.source = data;
      if (!data) { this.closed = true; return; }
      data.onmessage = (event: MessageEvent<TimedSound>) => { this.heard = Date.now(); this.buffer.write(event.data); };
    };
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    // Blocks are made in bursts, so the clock is taken from many of them.
    const offset = Date.now() - currentTime * 1000;
    this.clock = this.clock === null || Math.abs(offset - this.clock) > 100 ? offset : this.clock + (offset - this.clock) * 0.01;
    const out = outputs[0]![0]!;
    this.buffer.read(out, this.clock + currentTime * 1000, sampleRate);
    if (currentTime - this.reported > 0.5) {
      this.reported = currentTime;
      this.port.postMessage({ receiving: Date.now() - this.heard < 1000, missing: this.buffer.missing, jumps: this.buffer.jumps });
    }
    return !this.closed;
  }
}
registerProcessor('phone-sound', PhoneSound);
