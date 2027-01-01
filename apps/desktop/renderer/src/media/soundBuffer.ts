import type { TimedSound } from '@studio/shared';

const SIZE = 1 << 18; // over a second at any rate
const MASK = SIZE - 1;
/** Sudden moves are heard as a click, so after the first moments they are kept for large errors. */
const JUMP_S = 0.06;
const EARLY_JUMP_S = 0.008;
const EARLY_S = 2;
const MOST_CHANGE = 0.01;

/** Holds sound from a phone and plays each sample when it is due, however the two sound clocks drift apart. */
export class SoundBuffer {
  private readonly ring = new Float32Array(SIZE);
  private stream = -1;
  private rate = 48_000;
  /** When sample 0 was, or would have been, due. */
  private zero = 0;
  private position: number | null = null;
  private end = 0;
  private played = 0;
  /** Blocks that had to be played before all of their sound was here, and sudden moves to catch up. */
  missing = 0;
  jumps = 0;

  write({ stream, rate, start, samples, due }: TimedSound): void {
    const zero = due - (start / rate) * 1000;
    if (stream !== this.stream || rate !== this.rate || start < this.end - rate || start > this.end + rate) {
      this.ring.fill(0);
      this.stream = stream;
      this.rate = rate;
      this.zero = zero;
      this.position = null;
      this.played = 0;
      this.end = start;
    } else this.zero += (zero - this.zero) * (Math.abs(zero - this.zero) > JUMP_S * 1000 ? 1 : 0.05);
    const from = this.position === null ? 0 : Math.max(0, Math.ceil(this.position) - 1 - start);
    for (let i = from; i < samples.length; i += 1) this.ring[(start + i) & MASK] = samples[i]! / 32768;
    this.end = Math.max(this.end, start + samples.length);
  }

  /** `now` is the time at which the first sample of `out` will play. */
  read(out: Float32Array, now: number, outRate: number): void {
    if (this.stream === -1) { out.fill(0); return; }
    const wanted = ((now - this.zero) / 1000) * this.rate;
    let position = this.position;
    if (position === null) position = wanted;
    else if (Math.abs(wanted - position) > (this.played < EARLY_S * outRate ? EARLY_JUMP_S : JUMP_S) * this.rate) { this.clear(position, wanted); position = wanted; this.jumps += 1; }
    const late = (wanted - position) / this.rate;
    const step = (this.rate / outRate) * (1 + Math.max(-MOST_CHANGE, Math.min(MOST_CHANGE, late * 0.5)));
    this.played += out.length;
    const begin = position;
    if (position < this.end && position + out.length * step + 2 > this.end) this.missing += 1;
    for (let i = 0; i < out.length; i += 1) {
      const whole = Math.floor(position);
      const t = position - whole;
      const a = this.ring[(whole - 1) & MASK]!;
      const b = this.ring[whole & MASK]!;
      const c = this.ring[(whole + 1) & MASK]!;
      const d = this.ring[(whole + 2) & MASK]!;
      out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
      position += step;
    }
    this.clear(begin, position);
    this.position = position;
  }
  /** What has been played is silenced, so that sound which never arrives is heard as a gap and not as an echo. */
  private clear(from: number, to: number): void {
    const last = Math.min(Math.floor(to) - 1, Math.floor(from) + SIZE);
    for (let i = Math.floor(from) - 1; i < last; i += 1) this.ring[i & MASK] = 0;
  }
}
