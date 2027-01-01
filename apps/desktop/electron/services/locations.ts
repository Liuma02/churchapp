import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const schema = z.object({ database: z.string().nullable().catch(null), recordings: z.string().nullable().catch(null) });
type Chosen = z.infer<typeof schema>;

/** Folders the operator chose. Kept beside the databases, not in them, because they say where the databases are. */
export class Locations {
  private readonly file: string;
  private chosen: Chosen = { database: null, recordings: null };

  constructor(dataPath: string, private readonly defaults: { database: string; recordings: string }) {
    this.file = join(dataPath, 'locations.json');
    try { this.chosen = schema.parse(JSON.parse(readFileSync(this.file, 'utf8'))); } catch { /* none chosen yet */ }
    mkdirSync(dataPath, { recursive: true });
  }

  get database(): string { return this.chosen.database ?? this.defaults.database; }
  get recordings(): string { return this.chosen.recordings ?? this.defaults.recordings; }
  isCustom(which: keyof Chosen): boolean { return this.chosen[which] !== null; }

  set(which: keyof Chosen, folder: string | null): void {
    this.chosen = { ...this.chosen, [which]: folder };
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.chosen, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
}
