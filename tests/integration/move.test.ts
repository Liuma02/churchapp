import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { copyDatabases, holdsDatabases } from '../../apps/desktop/electron/services/moveDatabases';

let dir: string;
let from: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'studio-move-')); from = join(dir, 'from'); mkdirSync(from); writeFileSync(join(from, 'bible.db'), 'bible'); writeFileSync(join(from, 'application.db'), 'application'); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('copies both databases and keeps the originals', async () => {
  const to = join(dir, 'new', 'place');
  await copyDatabases(from, to);
  expect(readdirSync(to).sort()).toEqual(['application.db', 'bible.db']);
  expect(readFileSync(join(to, 'application.db'), 'utf8')).toBe('application');
  expect(holdsDatabases(from)).toBe(true);
});
it('never writes over another database, and leaves nothing half done', async () => {
  const to = join(dir, 'to');
  mkdirSync(to);
  writeFileSync(join(to, 'application.db'), 'someone else');
  await expect(copyDatabases(from, to)).rejects.toThrow(/already holds application.db/);
  expect(readFileSync(join(to, 'application.db'), 'utf8')).toBe('someone else');
  expect(existsSync(join(to, 'bible.db'))).toBe(false);
  await expect(copyDatabases(from, from.toUpperCase())).rejects.toThrow(/already in that folder/);
});
