/** The codec string is in the stream itself: the three bytes after the marker of the sequence header. */
export function h264Codec(data: Uint8Array): string | null {
  for (let i = 0; i + 7 < Math.min(data.length, 400); i += 1) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1 && (data[i + 3]! & 0x1f) === 7) return `avc1.${[4, 5, 6].map((n) => data[i + n]!.toString(16).padStart(2, '0')).join('')}`;
  }
  return null;
}
