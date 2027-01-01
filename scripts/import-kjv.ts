// Validates a Bible dataset, writes a report, and optionally imports it.
//   corepack pnpm kjv:import --validate-only
//   corepack pnpm kjv:import [--file dataset.json] [--database path\bible.db] [--report report.json]
import { BIBLE_MIGRATIONS, ImportError, importDataset, migrate, openDatabase, readDataset, validateDataset, verifyFts5 } from '@studio/database';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const BUNDLED = resolve('resources/bible/kjv.json');
const { values } = parseArgs({ options: { file: { type: 'string', default: BUNDLED }, database: { type: 'string' }, report: { type: 'string' }, 'validate-only': { type: 'boolean', default: false } } });
const file = resolve(values.file);

try {
  const raw = readFileSync(file);
  const dataset = readDataset(JSON.parse(raw.toString('utf8')));
  const report = { file: file === BUNDLED ? 'resources/bible/kjv.json' : file, sha256: createHash('sha256').update(raw).digest('hex'), translation: dataset.translation, headings: dataset.titles.length, validation: validateDataset(dataset) };
  if (values.report) writeFileSync(resolve(values.report), `${JSON.stringify(report, null, 2)}\n`);
  const { validation: v } = report;
  console.log(`${v.valid ? 'VALID' : 'INVALID'}: ${v.books} books, ${v.chapters} chapters, ${v.verses} verses, ${v.errorCount} problems`);
  v.errors.forEach((e) => console.error(`  ${e}`));
  if (!v.valid) process.exitCode = 1;
  else if (!values['validate-only']) {
    if (!values.database && !process.env.APPDATA) throw new Error('Name a database with --database');
    const path = resolve(values.database ?? join(process.env.APPDATA!, 'ProductionStudio', 'database', 'bible.db'));
    const db = openDatabase(path);
    try {
      verifyFts5(db);
      migrate(db, BIBLE_MIGRATIONS);
      let shown = -1;
      const result = importDataset(db, file, {
        origin: file === BUNDLED ? 'bundled' : 'user',
        onProgress: ({ done, total, label }) => { const step = total ? Math.floor((done / total) * 10) : 0; if (step !== shown) { shown = step; console.log(`${String(step * 10).padStart(3)}% ${label}`); } },
      });
      console.log(`${result.status}: ${result.inserted} added, ${result.updated} changed, ${result.removed} removed in ${path}`);
    } finally { db.close(); }
  }
} catch (error) {
  console.error(error instanceof ImportError || error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
