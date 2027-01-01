import { z } from 'zod';
import { colour } from './primitives';

/** How the Bible beside scripture looks and moves. */
export const bibleRevealSchema = z.object({
  coverColour: colour,
  goldColour: colour,
  /** How long it stays open after the last change of verse. */
  holdSeconds: z.number().min(2).max(60),
  /** Stay open until the scripture is cleared. */
  keepOpen: z.boolean(),
  speed: z.number().min(0.5).max(2),
  size: z.number().min(0.7).max(1.5),
  glow: z.number().min(0).max(1),
  /** Light draws fewer pictures a second and stops drawing while the Bible lies open. */
  quality: z.enum(['standard', 'light']),
});
export type BibleReveal = z.infer<typeof bibleRevealSchema>;

export const BIBLE_REVEAL: BibleReveal = { coverColour: '#65091c', goldColour: '#e2b55a', holdSeconds: 7, keepOpen: false, speed: 1, size: 1, glow: 0.5, quality: 'standard' };
export const BIBLE_PRESETS: ReadonlyArray<{ name: string; look: Pick<BibleReveal, 'coverColour' | 'goldColour' | 'speed' | 'size' | 'glow'> }> = [
  { name: 'Burgundy Holy Scriptures', look: { coverColour: '#65091c', goldColour: '#e2b55a', speed: 1, size: 1, glow: 0.5 } },
  { name: 'Classic Church', look: { coverColour: '#15120f', goldColour: '#e2b55a', speed: 0.9, size: 1, glow: 0.3 } },
  { name: 'Royal Gold', look: { coverColour: '#14306e', goldColour: '#f0c24f', speed: 0.9, size: 1.1, glow: 0.85 } },
  { name: 'Minimal Scripture', look: { coverColour: '#2b2d31', goldColour: '#d6d2c8', speed: 1.4, size: 0.8, glow: 0 } },
];

/** Seconds from below the picture to lying open, at normal speed. */
export const BIBLE_OPENING_SECONDS = 4.4;

/** When the Bible should close, or null to stay open. It never closes before it has finished opening. */
export function bibleClosesAt({ keepOpen, holdSeconds, speed }: BibleReveal, since: number, changedAt: number): number | null {
  return keepOpen ? null : Math.max(since + (BIBLE_OPENING_SECONDS / speed) * 1000, changedAt) + holdSeconds * 1000;
}
