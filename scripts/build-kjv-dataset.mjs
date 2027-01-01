// Converts the eBible.org public-domain KJV (USFM) into resources/bible/kjv.json.
//
//   node scripts/build-kjv-dataset.mjs [--vpl <file>] [--apocrypha-vpl <file>] [--compare <dir>]
//
// The source zips are kept in resources/bible/source and checked against pinned SHA-256 values. The 66 books come
// from eng-kjv2006 and the Apocrypha from eng-kjv, which are eBible.org's editions without and with it.
// --vpl      eBible's verse-per-line export of the same edition: every verse must match exactly.
// --apocrypha-vpl  the same for the edition with the Apocrypha.
// --compare  an independent KJV (aruljohn/Bible-kjv layout): differences are listed in the report.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(root, 'resources/bible/source/eng-kjv2006_usfm.zip');
const SOURCE_SHA256 = '78f16ccdd16a03866285e103a0bb147480efaab6466d345e6de26a6cf0486d92';
const APOCRYPHA = join(root, 'resources/bible/source/eng-kjv_usfm.zip');
const APOCRYPHA_SHA256 = '2d88d0a00a0af0862457416c15656f617cfa64fe4c52b68cd8c4127302385508';
const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };

for (const [file, expected] of [[SOURCE, SOURCE_SHA256], [APOCRYPHA, APOCRYPHA_SHA256]]) {
  const sha = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (sha !== expected) throw new Error(`Source checksum mismatch for ${file}: ${sha}`);
}

const CODES = 'GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV'.split(' ');
const NAMES = ['Genesis','Exodus','Leviticus','Numbers','Deuteronomy','Joshua','Judges','Ruth','1 Samuel','2 Samuel','1 Kings','2 Kings','1 Chronicles','2 Chronicles','Ezra','Nehemiah','Esther','Job','Psalms','Proverbs','Ecclesiastes','Song of Solomon','Isaiah','Jeremiah','Lamentations','Ezekiel','Daniel','Hosea','Joel','Amos','Obadiah','Jonah','Micah','Nahum','Habakkuk','Zephaniah','Haggai','Zechariah','Malachi','Matthew','Mark','Luke','John','Acts','Romans','1 Corinthians','2 Corinthians','Galatians','Ephesians','Philippians','Colossians','1 Thessalonians','2 Thessalonians','1 Timothy','2 Timothy','Titus','Philemon','Hebrews','James','1 Peter','2 Peter','1 John','2 John','3 John','Jude','Revelation'];
// USFM code, name, code in the verse-per-line export. In the order of the 1611 printing, numbered after Revelation.
const APOCRYPHA_BOOKS = [
  ['1ES', '1 Esdras', '1ES'], ['2ES', '2 Esdras', '4ES'], ['TOB', 'Tobit', 'TOB'], ['JDT', 'Judith', 'JDT'], ['ESG', 'Rest of Esther', 'ESG'],
  ['WIS', 'Wisdom of Solomon', 'WIS'], ['SIR', 'Ecclesiasticus', 'SIR'], ['BAR', 'Baruch', 'BAR'], ['S3Y', 'Song of the Three Holy Children', 'PRA'],
  ['SUS', 'Susanna', 'SUS'], ['BEL', 'Bel and the Dragon', 'BEL'], ['MAN', 'Prayer of Manasses', 'PRM'], ['1MA', '1 Maccabees', '1MA'], ['2MA', '2 Maccabees', '2MA'],
];

const clean = (usfm) => usfm
  .replace(/\\f .*?\\f\*/gs, '')
  .replace(/\\\+?w ([^|\\]*)(\|[^\\]*)?\\\+?w\*/g, '$1')
  .replace(/\\\+?(add|nd|wj|tl)\*?/g, (m) => (m.endsWith('*') ? '' : '\u0001'))
  .replace(/\u0001 ?/g, '')
  .replace(/[¶\[\]]/g, '') // pilcrows, and the one editorial bracket at 1 John 2:23
  .replace(/\s+/g, ' ')
  .trim();

/** `skipped` collects prose printed before the first verse of a chapter: the prologues of Ecclesiasticus. */
function parseBook(usfm, skipped = null) {
  const chapters = [];
  let chapter = null, target = null;
  for (const line of usfm.split(/\r?\n/)) {
    const m = /^\\([a-z]+\d?)\s?(.*)$/s.exec(line);
    const [marker, rest] = m ? [m[1], m[2]] : ['', line];
    if (marker === 'c') { chapter = { chapter: Number(rest), verses: [] }; chapters.push(chapter); target = null; }
    else if (!chapter) continue;
    else if (marker === 'd' && chapter.verses.length === 0) { chapter.title = rest; target = 'title'; }
    else if (marker === 'v') {
      const v = /^(\d+)\s(.*)$/s.exec(rest);
      if (!v) throw new Error(`Unreadable verse line: ${line.slice(0, 80)}`);
      chapter.verses.push({ verse: Number(v[1]), text: v[2] }); target = 'verse';
    } else if (['p', 'q1', 'b', 'd', '', 'add', 'w', 'nd', 'wj', 'tl', 'f'].includes(marker)) {
      const text = ['p', 'q1', 'b', 'd', ''].includes(marker) ? rest : line;
      if (!text.trim()) continue;
      if (target === 'verse') chapter.verses.at(-1).text += ` ${text}`;
      else if (target === 'title') chapter.title += ` ${text}`;
      else if (skipped) skipped.push(text);
      else throw new Error(`Text outside a verse: ${line.slice(0, 80)}`);
    } else if (!['s1', 'ms1'].includes(marker)) throw new Error(`Unhandled USFM marker \\${marker}`);
  }
  for (const c of chapters) {
    if (c.title) c.title = clean(c.title);
    for (const v of c.verses) {
      v.text = clean(v.text);
      if (!v.text || /[\\|\[\]{}<>*]/.test(v.text)) throw new Error(`Markup left in text: ${v.text}`);
    }
  }
  return chapters;
}

function readBooks(zip, wanted, firstNumber, skipped = null) {
  const work = mkdtempSync(join(tmpdir(), 'kjv-'));
  try {
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'bsdtar';
    execFileSync(tar, ['-xf', zip, '-C', work]);
    const files = readdirSync(work);
    return wanted.map(([code, name], i) => {
      const file = files.find((f) => f.endsWith('.usfm') && f.slice(3, 6) === code);
      if (!file) throw new Error(`Missing USFM file for ${code}`);
      return { number: firstNumber + i, code, name, chapters: parseBook(readFileSync(join(work, file), 'utf8'), skipped) };
    });
  } finally { rmSync(work, { recursive: true, force: true }); }
}
const books = readBooks(SOURCE, CODES.map((code, i) => [code, NAMES[i]]), 1);
const prologues = [];
const apocrypha = readBooks(APOCRYPHA, APOCRYPHA_BOOKS, books.length + 1, prologues);
console.log(`Apocrypha: books ${apocrypha.length}, chapters ${apocrypha.reduce((n, b) => n + b.chapters.length, 0)}, verses ${apocrypha.reduce((n, b) => n + b.chapters.reduce((m, c) => m + c.verses.length, 0), 0)}; ${prologues.length} prologue paragraphs without verse numbers left out`);

const flat = books.flatMap((b) => b.chapters.flatMap((c) => c.verses.map((v) => ({ key: `${b.name} ${c.chapter}:${v.verse}`, title: v.verse === 1 ? c.title : undefined, text: v.text }))));
console.log(`Books ${books.length}, chapters ${books.reduce((n, b) => n + b.chapters.length, 0)}, verses ${flat.length}`);

const out = [];
if (arg('--vpl')) {
  const lines = readFileSync(arg('--vpl'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const norm = (s) => s.replace(/[\[\]¶]/g, '').replace(/\s+/g, ' ').trim();
  const bad = lines.flatMap((l, i) => {
    const theirs = norm(l.replace(/^\S+ \d+:\d+ /, ''));
    const v = flat[i]; const ours = norm(`${v?.title ?? ''} ${v?.text ?? ''}`);
    return ours === theirs ? [] : [`${v?.key}\n  ours  : ${ours}\n  theirs: ${theirs}`];
  });
  console.log(`VPL cross-check: ${lines.length} lines, ${bad.length} differences`);
  bad.slice(0, 8).forEach((b) => console.log(b));
  out.push({ source: 'eBible.org eng-kjv2006 verse-per-line export', compared: lines.length, differences: bad.length });
}
if (arg('--apocrypha-vpl')) {
  const codes = new Set(APOCRYPHA_BOOKS.map((b) => b[2]));
  const theirs = new Map(readFileSync(arg('--apocrypha-vpl'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((l) => {
    const m = /^(\S+) (\d+):(\d+) (.*)$/.exec(l);
    return m && codes.has(m[1]) ? [[`${m[1]} ${m[2]}:${m[3]}`, m[4].replace(/[\[\]¶]/g, '').replace(/\s+/g, ' ').trim()]] : [];
  }));
  const compared = theirs.size;
  const bad = [];
  apocrypha.forEach((b, i) => b.chapters.forEach((c) => c.verses.forEach((v) => {
    const key = `${APOCRYPHA_BOOKS[i][2]} ${c.chapter}:${v.verse}`;
    if (theirs.get(key) !== v.text) bad.push(`${key}\n  ours  : ${v.text}\n  theirs: ${theirs.get(key)}`);
    theirs.delete(key);
  })));
  for (const key of theirs.keys()) bad.push(`${key}: only in the verse-per-line export`);
  console.log(`Apocrypha VPL cross-check: ${compared} lines, ${bad.length} differences`);
  bad.slice(0, 8).forEach((b) => console.log(b));
  out.push({ source: 'eBible.org eng-kjv verse-per-line export, Apocrypha', compared, differences: bad.length });
}
if (arg('--compare')) {
  const dir = arg('--compare');
  const words = (s) => s.toLowerCase().replace(/æ/g, 'ae').replace(/[^a-z]/g, '');
  const theirs = new Map();
  for (const n of NAMES) {
    const j = JSON.parse(readFileSync(join(dir, `${n.replace(/ /g, '')}.json`), 'utf8'));
    for (const c of j.chapters) for (const v of c.verses) theirs.set(`${n} ${Number(c.chapter)}:${Number(v.verse)}`, v.text);
  }
  const ours = new Set(flat.map((v) => v.key));
  const missing = [...theirs.keys()].filter((k) => !ours.has(k)).concat([...ours].filter((k) => !theirs.has(k)));
  const diffs = flat.filter((v) => theirs.has(v.key) && words(v.text) !== words(theirs.get(v.key)))
    .map((v) => ({ reference: v.key, bundled: v.text, other: theirs.get(v.key) }));
  console.log(`Independent cross-check: ${theirs.size} verses, ${missing.length} numbering mismatches, ${diffs.length} wording/spelling differences`);
  out.push({ source: 'github.com/aruljohn/Bible-kjv', compared: theirs.size, numberingMismatches: missing, wordingDifferences: diffs });
}

const all = [...books, ...apocrypha];
const dataset = {
  format: 'production-studio-bible/1',
  translation: {
    code: 'KJV', name: 'King James Version', language: 'en',
    source: 'eBible.org eng-kjv2006 (USFM), courtesy of the CrossWire Bible Society and eBible.org — https://ebible.org/find/details.php?id=eng-kjv2006; Apocrypha from eng-kjv, https://ebible.org/find/details.php?id=eng-kjv',
    licence: 'Public Domain. In the United Kingdom, printing is subject to Crown letters patent.',
    version: '1769 standardised text with the Apocrypha, eBible.org sources dated 2026-11-15',
    sourceSha256: SOURCE_SHA256, apocryphaSha256: APOCRYPHA_SHA256,
  },
  books: all,
};
writeFileSync(join(root, 'resources/bible/kjv.json'), JSON.stringify(dataset) + '\n');
if (out.length) { // checks that were not run this time keep their last result
  const path = join(root, 'resources/bible/cross-check.json');
  const kept = JSON.parse(readFileSync(path, 'utf8')).filter((e) => !out.some((o) => o.source === e.source));
  writeFileSync(path, JSON.stringify([...kept, ...out], null, 2) + '\n');
}
// The Rest of Esther starts at 10:4, so the last verse number of a chapter is kept, 0 for chapters a book does not have.
const counts = {}, firsts = {};
for (const b of all) {
  counts[b.number] = Array.from({ length: b.chapters.at(-1).chapter }, () => 0);
  for (const c of b.chapters) {
    const first = c.verses[0].verse;
    if (c.verses.some((v, i) => v.verse !== first + i)) throw new Error(`${b.name} ${c.chapter}: verse numbers are not in order`);
    counts[b.number][c.chapter - 1] = c.verses.at(-1).verse;
    if (first !== 1) (firsts[b.number] ??= {})[c.chapter] = first;
  }
}
writeFileSync(join(root, 'packages/scripture-engine/src/references/versification.ts'),
  '// Generated by scripts/build-kjv-dataset.mjs: the last verse of each chapter in the KJV, by book number.\n// 0 marks a chapter the book does not have.\n'
  + 'export const VERSE_COUNTS: Readonly<Record<number, readonly number[]>> = {\n'
  + Object.entries(counts).map(([n, c]) => `  ${n}: [${c.join(', ')}],`).join('\n') + '\n};\n'
  + '/** Chapters that do not start at verse 1, by book and chapter. */\nexport const FIRST_VERSES: Readonly<Record<number, Readonly<Record<number, number>>>> = '
  + `${JSON.stringify(firsts).replace(/"/g, '').replace(/([:{])(?=\S)/g, '$1 ').replace(/}/g, ' }')};\n`);
