// Measures the database service with the real KJV. Results describe the computer it runs on.
import { DatabaseService } from '@studio/database';
import { BOOKS, chapterCount, verseCount } from '@studio/scripture-engine';
import type { SearchMode } from '@studio/shared';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'studio-bench-'));
const importStart = performance.now();
let service = new DatabaseService({ directory, bundledBible: 'resources/bible/kjv.json' });
const importMs = performance.now() - importStart;
service.close();
const openStart = performance.now();
service = new DatabaseService({ directory, bundledBible: 'resources/bible/kjv.json' });
const openMs = performance.now() - openStart;

let seed = 42;
const random = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const randomChapter = () => { const b = BOOKS[random(66)]!; return { b, c: 1 + random(chapterCount(b.number)) }; };
const search = (query: string, mode: SearchMode) => service.run('bible.search', { query, mode, translation: 'KJV' });
const pick = (list: string[]): string => list[random(list.length)]!;

const PHRASES = ['the lord is my shepherd', 'for god so loved the world', 'faith without works', 'in the beginning', 'fear not', 'the kingdom of heaven', 'mercy endureth for ever', 'be strong and of a good courage'];
const WORDS = ['shepherd', 'faith hope charity', 'grace peace', 'love', 'righteousness', 'bethlehem', 'light darkness', 'king david', 'living water'];
const cases: Array<[string, number, () => unknown]> = [
  ['Reference lookup (parse, one verse)', 3000, () => { const { b, c } = randomChapter(); return search(`${b.abbreviation} ${c}:${1 + random(verseCount(b.number, c))}`, 'reference'); }],
  ['Chapter lookup', 3000, () => { const { b, c } = randomChapter(); return service.run('bible.chapter', { translation: 'KJV', bookNumber: b.number, chapter: c }); }],
  ['Phrase search', 1000, () => search(pick(PHRASES), 'phrase')],
  ['Keyword search', 1000, () => search(pick(WORDS), 'keyword')],
  ['Worst case: keyword "the"', 20, () => search('the', 'keyword')],
  ['Suggestions while typing', 500, () => service.run('bible.suggest', { query: pick(['shep', 'jn 3 1', 'phil', 'beginn', 'righteous']), translation: 'KJV' })],
];
const round = (n: number): number => Math.round(n * 1000) / 1000;
const results = cases.map(([name, runs, action]) => {
  const start = performance.now();
  action();
  const first = performance.now() - start;
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) { const t = performance.now(); action(); times.push(performance.now() - t); }
  times.sort((a, b) => a - b);
  const at = (q: number): number => round(times[Math.min(times.length - 1, Math.floor(times.length * q))]!);
  return { name, runs, firstMs: round(first), medianMs: at(0.5), p95Ms: at(0.95), p99Ms: at(0.99), maxMs: at(1) };
});
console.table(Object.fromEntries(results.map(({ name, ...r }) => [name, r])));
console.log(`First start with import: ${Math.round(importMs)} ms. Later starts: ${Math.round(openMs)} ms.`);
if (process.argv[2]) writeFileSync(process.argv[2], `${JSON.stringify({ cpu: cpus()[0]?.model.trim(), electron: process.versions.electron, importMs: Math.round(importMs), openMs: Math.round(openMs), results }, null, 2)}\n`);
service.close();
rmSync(directory, { recursive: true, force: true });
