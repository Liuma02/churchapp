import { MARK_END, MARK_START, buildFtsQuery, markMatches, modernWordingReference, parseReferences, tokenise, unquote } from '@studio/scripture-engine';
import { contiguousRuns, dbOperationSchemas, outputCommandSchema, paginateVerses, settingsSchema, themeSchema } from '@studio/shared';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const show = (s: string): string => s.replaceAll(MARK_START, '[').replaceAll(MARK_END, ']');

describe('FTS query construction', () => {
  it('quotes every term so FTS operators are inert', () => {
    expect(buildFtsQuery('love OR "hate" NEAR(x) text:* -y', 'all')).toBe('{text joined} : ("love" AND "or" AND "hate" AND "near" AND "x" AND "text" AND "y")');
    expect(buildFtsQuery('faith without works', 'phrase')).toBe('{text joined} : "faith without works"');
    expect(buildFtsQuery('the shep', 'prefix')).toBe('{text joined} : ("the" AND "shep" *)');
  });
  it('returns null when there is nothing to search for', () => expect(buildFtsQuery('  ?! "" ', 'all')).toBeNull());
  it('limits the number of terms', () => expect(tokenise('a '.repeat(150))).toHaveLength(24));
  it('removes surrounding quotation marks only', () => {
    expect(unquote('“Love is patient”')).toEqual({ text: 'Love is patient', quoted: true });
    expect(unquote("God's love")).toEqual({ text: "God's love", quoted: false });
  });
});

describe('highlighting', () => {
  it.each([
    ['The LORD is my shepherd; I shall not want.', 'the lord is my shepherd', 'phrase', '[The LORD is my shepherd]; I shall not want.'],
    ['faith, if it hath not works', 'faith works', 'all', '[faith], if it hath not [works]'],
    ['born in Beth-lehem of Judaea', 'bethlehem', 'all', 'born in [Beth-lehem] of Judaea'],
    ['the shepherds abiding', 'shep', 'prefix', 'the [shepherds] abiding'],
    ['another other', 'other', 'all', 'another [other]'],
    ['God’s mercy', "god's", 'all', '[God’s] mercy'],
  ] as const)('%s / %s', (text, query, match, expected) => expect(show(markMatches(text, query, match))).toBe(expected));
});

it('modern wording suggestions are valid references', () => {
  expect(modernWordingReference('"Love is patient"')).toBe('1 Corinthians 13:4');
  expect(modernWordingReference('the lord is my shepherd')).toBeNull();
  for (const q of ['do not be anxious', 'be strong and courageous', 'new creation', 'go and make disciples']) {
    expect(parseReferences(modernWordingReference(q)!).ok, q).toBe(true);
  }
});

describe('slides', () => {
  const verse = (n: number, size = 100) => ({ chapter: 1, verse: n, text: 'x'.repeat(size) });
  it('splits between verses and loses none', () => {
    const verses = Array.from({ length: 11 }, (_, i) => verse(i + 1));
    const pages = paginateVerses(verses, 420);
    expect(pages.map((p) => p.length)).toEqual([4, 4, 3]);
    expect(pages.flat()).toEqual(verses);
  });
  it('keeps one very long verse on its own slide', () => expect(paginateVerses([verse(1, 900), verse(2)], 420).map((p) => p.length)).toEqual([1, 1]));
  it('groups a selection into passages', () => expect(contiguousRuns([1, 2, 3, 7, 9, 10].map((n) => verse(n))).map((r) => r.map((v) => v.verse))).toEqual([[1, 2, 3], [7], [9, 10]]));
});

describe('validation', () => {
  it('bundles at least three valid themes', () => {
    const themes = readdirSync('resources/themes').filter((f) => f.endsWith('.json')).map((f) => themeSchema.parse(JSON.parse(readFileSync(`resources/themes/${f}`, 'utf8'))));
    expect(themes.map((t) => t.name).sort()).toEqual(expect.arrayContaining(['Classic Church', 'Minimal Presentation', 'Modern Broadcast']));
  });
  it('fills settings defaults and rejects unknown settings', () => {
    expect(settingsSchema.parse({})).toMatchObject({ defaultTranslation: 'KJV', appearance: 'charcoal' });
    expect(dbOperationSchemas['settings.update'].safeParse({ hack: 1 }).success).toBe(false);
  });
  it('a partial settings change does not reset the others', () => expect(dbOperationSchemas['settings.update'].parse({ appearance: 'light' })).toEqual({ appearance: 'light' }));
  it('rejects malformed output commands', () => {
    expect(outputCommandSchema.safeParse({ type: 'PROJECT_SCRIPTURE' }).success).toBe(false);
    expect(outputCommandSchema.safeParse({ type: 'RUN' }).success).toBe(false);
    expect(outputCommandSchema.safeParse({ type: 'CLEAR_OUTPUT' }).success).toBe(true);
  });
});
