import type { SoundPacket } from '@studio/shared';

const HEADER = 16;
const MOST_SAMPLES = 9600;
/**
 * A sound packet from a phone: one byte 2, one byte that changes when the microphone is opened again, two unused,
 * the sample rate (4 bytes) and the number of the first sample (8 bytes, floating point), most significant byte
 * first. Then one channel of 16-bit samples, least significant byte first.
 */
export function readSound(data: ArrayBuffer): SoundPacket | null {
  const count = (data.byteLength - HEADER) / 2;
  if (count < 1 || count > MOST_SAMPLES || !Number.isInteger(count)) return null;
  const view = new DataView(data);
  const [rate, start] = [view.getUint32(4), view.getFloat64(8)];
  if (view.getUint8(0) !== 2 || rate < 8000 || rate > 192_000 || !Number.isSafeInteger(start) || start < 0) return null;
  return { stream: view.getUint8(1), rate, start, samples: new Int16Array(data, HEADER, count) };
}
