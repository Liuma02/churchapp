import { describe, expect, it } from 'vitest';
import { SoundBuffer } from '../../apps/desktop/renderer/src/media/soundBuffer';
import { readSound } from '../../apps/desktop/renderer/src/media/soundPacket';
import { Timeline } from '../../apps/desktop/renderer/src/media/timeline';

function packet({ stream = 3, rate = 48_000, start = 960, samples = [1, -2, 32767] } = {}): ArrayBuffer {
  const data = new ArrayBuffer(16 + samples.length * 2);
  const view = new DataView(data);
  view.setUint8(0, 2); view.setUint8(1, stream); view.setUint32(4, rate); view.setFloat64(8, start);
  samples.forEach((s, i) => view.setInt16(16 + i * 2, s, true));
  return data;
}

describe('sound packets', () => {
  it('are read as they were written', () => {
    expect(readSound(packet())).toEqual({ stream: 3, rate: 48_000, start: 960, samples: Int16Array.of(1, -2, 32767) });
  });
  it('are refused when they make no sense', () => {
    for (const bad of [new ArrayBuffer(0), new ArrayBuffer(16), new ArrayBuffer(19), packet({ rate: 0 }), packet({ rate: 1e6 }), packet({ start: -1 }), packet({ start: 0.5 }), packet({ start: NaN }), packet({ samples: Array<number>(9601).fill(0) }), new ArrayBuffer(40)]) expect(readSound(bad)).toBeNull();
  });
});

describe('timeline', () => {
  /** A phone whose clocks begin anywhere, on a network with uneven delays. */
  function run({ videoStart = 900_000, soundStart = 0, encodeMs = 40, captureMs = 25, soundMs = 20, net = 8, jitter = 30, correctionMs = 0, seconds = 20 } = {}): { gaps: number[]; line: Timeline; late: number } {
    const line = new Timeline();
    line.correctionMs = correctionMs;
    const events: Array<{ at: number; kind: 'v' | 's'; t: number }> = [];
    let seed = 7;
    const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let t = 0; t < seconds * 1000; t += 40) events.push({ at: 1e12 + t + captureMs + encodeMs + net + random() * jitter, kind: 'v', t });
    for (let t = 0; t < seconds * 1000; t += 10) events.push({ at: 1e12 + t + soundMs + net + random() * jitter, kind: 's', t });
    const due = { v: new Map<number, number>(), s: new Map<number, number>() };
    let tick = 0;
    let late = 0;
    for (const e of events.sort((a, b) => a.at - b.at)) {
      if (e.at > tick) { line.adjust(e.at); tick = e.at + 1000; }
      const d = e.kind === 'v' ? line.pictureDue(videoStart + e.t, e.at, captureMs + encodeMs) : line.soundDue(1, soundStart + e.t, e.at, soundMs);
      if (d !== null) { due[e.kind].set(e.t, d); if (e.t > 5000 && d < e.at) late += 1; }
    }
    return { gaps: [...due.v].filter(([t]) => t > 5000 && due.s.has(t)).map(([t, d]) => d - due.s.get(t)!), line, late };
  }
  it('gives picture and sound of the same moment the same time', () => {
    const { gaps, late } = run();
    expect(gaps.length).toBeGreaterThan(300);
    expect(Math.max(...gaps.map(Math.abs))).toBeLessThan(12);
    expect(late).toBe(0);
  });
  it('holds longer on a slow network, within a limit', () => {
    expect(run({ jitter: 5 }).line.heldMs).toBeLessThan(run({ jitter: 120 }).line.heldMs);
    expect(run({ jitter: 2000 }).line.heldMs).toBeLessThanOrEqual(350);
  });
  it('moves only one side when corrected by ear', () => {
    const middle = (all: number[]): number => all.toSorted((a, b) => a - b)[all.length >> 1]!;
    expect(middle(run({ correctionMs: 100 }).gaps)).toBeCloseTo(-100, -1.3);
    expect(middle(run({ correctionMs: -100 }).gaps)).toBeCloseTo(100, -1.3);
  });
  it('shows pictures at once when there is no sound', () => {
    const line = new Timeline();
    expect(line.pictureDue(0, 1000, 0)).toBeNull();
    line.soundDue(1, 0, 1000, 0);
    expect(line.pictureDue(40, 1040, 0)).not.toBeNull();
    expect(line.pictureDue(3000, 4000, 0)).toBeNull();
  });
  it('starts again when a counter wraps round or a clock is set', () => {
    const line = new Timeline();
    line.soundDue(1, 0, 1e6, 0);
    line.pictureDue(47_721_858, 1e6, 0);
    line.soundDue(1, 40, 1e6 + 40, 0);
    expect(line.pictureDue(0, 1e6 + 40, 0)! - 1e6 - 40).toBeCloseTo(line.heldMs, 0);
  });
});

describe('sound buffer', () => {
  /** Plays a tone sent by a phone whose sound clock runs at `speed`, and returns what comes out. */
  function play(speed: number, { rate = 48_000, seconds = 10, drop = 0 } = {}): { out: Float32Array; buffer: SoundBuffer } {
    const buffer = new SoundBuffer();
    const size = rate / 100;
    const out = new Float32Array(seconds * 48_000);
    let sent = 0;
    for (let at = 0; at < out.length; at += 128) {
      const now = (at / 48_000) * 1000;
      while ((sent / rate / speed) * 1000 < now + 60) {
        const samples = Int16Array.from({ length: size }, (_, i) => Math.sin((2 * Math.PI * 440 * (sent + i)) / rate) * 16_000);
        if (!drop || (sent / size) % drop !== 1) buffer.write({ stream: 1, rate, start: sent, samples, due: 100 + (sent / rate / speed) * 1000 });
        sent += size;
      }
      buffer.read(out.subarray(at, at + 128), now, 48_000);
    }
    return { out, buffer };
  }
  const steepest = (out: Float32Array): number => { let most = 0; for (let i = 48_000; i < out.length; i += 1) most = Math.max(most, Math.abs(out[i]! - out[i - 1]!)); return most; };
  it('plays every sample when it is due', () => {
    const { out, buffer } = play(1);
    expect(out.findIndex((s) => Math.abs(s) > 0.01) / 48).toBeCloseTo(100, 0);
    expect([buffer.missing, buffer.jumps]).toEqual([0, 0]);
  });
  it('follows a phone whose clock is fast or slow, without a click', () => {
    for (const speed of [0.9997, 1.0003]) {
      const { out, buffer } = play(speed, { seconds: 60 });
      expect([buffer.missing, buffer.jumps]).toEqual([0, 0]);
      expect(steepest(out)).toBeLessThan(0.03);
    }
  });
  it('plays a phone that records at another rate at the right pitch', () => {
    const { out } = play(1, { rate: 44_100 });
    let crossings = 0;
    for (let i = 48_001; i < 480_000; i += 1) if (out[i - 1]! < 0 && out[i]! >= 0) crossings += 1;
    expect(crossings / 9).toBeCloseTo(440, 0);
  });
  it('leaves a gap where a packet was lost, not an echo of old sound', () => {
    const { out, buffer } = play(1, { drop: 50 });
    expect(buffer.jumps).toBe(0);
    const lost = 48_000 * 6 + 4800 + 480 + 240; // the middle of a lost packet, six seconds in
    expect(Math.max(...out.subarray(lost - 100, lost + 100).map(Math.abs))).toBeLessThan(0.001);
  });
  it('starts afresh when the microphone is opened again', () => {
    const { buffer } = play(1, { seconds: 1 });
    buffer.write({ stream: 2, rate: 48_000, start: 0, samples: new Int16Array(480).fill(16_384), due: 5000 });
    const out = new Float32Array(128);
    buffer.read(out, 5002, 48_000);
    expect(out[60]).toBeCloseTo(0.5, 2);
  });
});
