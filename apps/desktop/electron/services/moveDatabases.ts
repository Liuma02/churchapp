import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FILES = ['bible.db', 'application.db'] as const;
export const holdsDatabases = (folder: string): boolean => existsSync(join(folder, 'application.db'));

/** Copies both closed databases, then checks the sizes. The originals stay where they were. */
export async function copyDatabases(from: string, to: string): Promise<void> {
  if (resolve(from).toLowerCase() === resolve(to).toLowerCase()) throw new Error('The databases are already in that folder.');
  await mkdir(to, { recursive: true });
  const probe = join(to, '.production-studio-write-test');
  try { await writeFile(probe, ''); await rm(probe); } catch { throw new Error('Production Studio cannot write to that folder.'); }
  const made: string[] = [];
  try {
    for (const file of FILES) {
      const [source, target] = [join(from, file), join(to, file)];
      if (!existsSync(source)) continue;
      if (existsSync(target)) throw new Error(`That folder already holds ${file}.`);
      await copyFile(source, `${target}.part`);
      if ((await stat(source)).size !== (await stat(`${target}.part`)).size) throw new Error('The copy was not complete.');
      await rename(`${target}.part`, target);
      made.push(target);
    }
  } catch (error) {
    for (const file of FILES) await rm(join(to, `${file}.part`), { force: true });
    for (const file of made) await rm(file, { force: true });
    throw (error as NodeJS.ErrnoException).code === 'ENOSPC' ? new Error('There is not enough space in that folder.') : error;
  }
}
