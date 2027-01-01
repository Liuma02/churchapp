import { BIBLE_PRESETS, BIBLE_REVEAL, bibleClosesAt, bibleSizeOnBanner, bibleRevealSchema, settingsSchema } from '@studio/shared';
import { describe, expect, it } from 'vitest';

describe('the Bible beside scripture', () => {
  it('closes after its wait, counted from when it lies open', () => {
    expect(bibleClosesAt(BIBLE_REVEAL, 1000, 1000)).toBe(1000 + 4400 + 7000);
    expect(bibleClosesAt({ ...BIBLE_REVEAL, speed: 2, holdSeconds: 3 }, 0, 0)).toBe(2200 + 3000);
  });
  it('waits afresh after another verse, and never closes while opening', () => {
    expect(bibleClosesAt(BIBLE_REVEAL, 0, 9000)).toBe(16_000);
    expect(bibleClosesAt(BIBLE_REVEAL, 0, 500)).toBe(11_400);
  });
  it('draws the Bible to suit the height of its banner', () => {
    expect(bibleSizeOnBanner({ size: 1, bannerHeight: 0.4 })).toBe(1);
    expect(bibleSizeOnBanner({ size: 1, bannerHeight: 0.2 })).toBe(0.5);
    expect(bibleSizeOnBanner({ size: 1.5, bannerHeight: 0.5 })).toBe(1.5);
  });
  it('stays open when asked to', () => expect(bibleClosesAt({ ...BIBLE_REVEAL, keepOpen: true }, 0, 0)).toBeNull());
  it('has valid presets, and settings from before it existed still load', () => {
    for (const { look } of BIBLE_PRESETS) expect(bibleRevealSchema.safeParse({ ...BIBLE_REVEAL, ...look }).success).toBe(true);
    const { banner, bannerStrength, bannerHeight, font, referenceColour, textColour, ...older } = { ...BIBLE_REVEAL, coverColour: '#123f2c' };
    expect(settingsSchema.parse({ bibleReveal: older }).bibleReveal).toEqual({ ...older, banner, bannerStrength, bannerHeight, font, referenceColour, textColour });
    expect(settingsSchema.parse({}).bibleReveal).toEqual(BIBLE_REVEAL);
  });
});
