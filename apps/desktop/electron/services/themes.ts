import { themeSchema, type Theme, type ThemeEntry } from '@studio/shared';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const FALLBACK = 'classic-church';

/** Themes are JSON files: read-only ones ship with the app, the operator's own live in the data folder. */
export class ThemeStore {
  private entries: ThemeEntry[] = [];
  constructor(private readonly builtInDir: string, private readonly userDir: string) {}

  async load(): Promise<void> {
    await mkdir(this.userDir, { recursive: true });
    const builtIn = await this.readAll(this.builtInDir, true);
    const ids = new Set(builtIn.map((e) => e.theme.id));
    const own = (await this.readAll(this.userDir, false)).filter((e) => !ids.has(e.theme.id));
    this.entries = [...builtIn, ...own];
    if (!builtIn.some((e) => e.theme.id === FALLBACK)) throw new Error(`The bundled theme ${FALLBACK} is missing`);
  }

  list(): ThemeEntry[] { return this.entries; }

  /** Falls back to the standard theme when a chosen theme has been deleted. */
  resolve(...ids: Array<string | null | undefined>): Theme {
    for (const id of [...ids, FALLBACK]) {
      const entry = this.entries.find((e) => e.theme.id === id);
      if (entry) return entry.theme;
    }
    throw new Error('No themes are loaded');
  }

  async save(theme: Theme): Promise<ThemeEntry[]> {
    const valid = themeSchema.parse(theme);
    const existing = this.entries.find((e) => e.theme.id === valid.id);
    if (existing?.builtIn) throw new Error('Built-in themes cannot be changed. Duplicate the theme first.');
    const file = join(this.userDir, `${valid.id}.json`);
    await writeFile(`${file}.tmp`, `${JSON.stringify(valid, null, 2)}\n`, 'utf8');
    await rename(`${file}.tmp`, file);
    this.entries = existing ? this.entries.map((e) => (e === existing ? { ...e, theme: valid } : e)) : [...this.entries, { theme: valid, builtIn: false }];
    return this.entries;
  }

  async remove(id: string): Promise<ThemeEntry[]> {
    const entry = this.entries.find((e) => e.theme.id === id);
    if (entry?.builtIn) throw new Error('Built-in themes cannot be deleted.');
    if (entry) {
      await rm(join(this.userDir, `${id}.json`), { force: true });
      this.entries = this.entries.filter((e) => e !== entry);
    }
    return this.entries;
  }

  private async readAll(dir: string, builtIn: boolean): Promise<ThemeEntry[]> {
    const entries: ThemeEntry[] = [];
    for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()) {
      try {
        const theme = themeSchema.parse(JSON.parse(await readFile(join(dir, file), 'utf8')));
        if (`${theme.id}.json` !== file) throw new Error('the id must match the file name');
        entries.push({ theme, builtIn });
      } catch (error) { console.error(`[themes] ${file} was skipped:`, error instanceof Error ? error.message : error); }
    }
    return entries;
  }
}
