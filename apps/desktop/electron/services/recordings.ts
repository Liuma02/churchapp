import type { Recording } from '@studio/shared';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseClient } from './databaseClient';

const MINIMUM_FREE = 1_000_000_000;
const STOP_BELOW = 300_000_000;
const two = (n: number): string => String(n).padStart(2, '0');
export const recordingName = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;

/** Writes one recording at a time. Each piece goes to disk as it arrives, so a crash loses only the last second. */
export class RecordingFile {
  bytes = 0;
  private failed: Error | null = null;
  private constructor(readonly entry: Recording, private readonly stream: WriteStream, private readonly folder: string, private readonly database: DatabaseClient) {
    stream.on('error', (error) => { this.failed = error; });
  }

  static async create(folder: string, size: { width: number; height: number }, database: DatabaseClient): Promise<RecordingFile> {
    await mkdir(folder, { recursive: true });
    if ((await freeSpace(folder)) < MINIMUM_FREE) throw new Error('There is less than 1 GB free on the drive for recordings.');
    const name = recordingName(new Date());
    const path = join(folder, `${name}.mp4`);
    const stream = createWriteStream(path, { flags: 'wx' });
    await new Promise<void>((resolve, reject) => { stream.once('open', () => resolve()); stream.once('error', reject); });
    const entry = await database.run('recordings.start', { name, path, ...size });
    if (!entry.ok) { stream.destroy(); throw new Error(entry.error.message); }
    return new RecordingFile(entry.data, stream, folder, database);
  }

  /** Returns a reason to stop when the disk is failing or nearly full. */
  async write(chunk: Uint8Array): Promise<string | null> {
    if (this.failed) return `The recording could not be written: ${this.failed.message}`;
    this.bytes += chunk.byteLength;
    if (!this.stream.write(chunk)) await new Promise<void>((resolve) => { const done = (): void => { this.stream.off('drain', done); this.stream.off('error', done); resolve(); }; this.stream.once('drain', done); this.stream.once('error', done); });
    return (await freeSpace(this.folder)) < STOP_BELOW ? 'The drive is almost full, so recording was stopped.' : null;
  }

  async finish(status: 'complete' | 'interrupted', durationMs: number | null): Promise<void> {
    await new Promise<void>((resolve) => { if (this.stream.destroyed) resolve(); else this.stream.end(() => resolve()); });
    await this.database.run('recordings.finish', { id: this.entry.id, status: this.failed ? 'interrupted' : status, durationMs, sizeBytes: this.bytes });
  }
}

const freeSpace = async (folder: string): Promise<number> => { const s = await statfs(folder); return s.bavail * s.bsize; };

/** Recordings still marked as running were cut short when the application last ended. */
export async function closeInterrupted(database: DatabaseClient): Promise<void> {
  const list = await database.run('recordings.list', undefined);
  if (!list.ok) return;
  for (const r of list.data.filter((x) => x.status === 'recording')) {
    const size = await stat(r.path).then((s) => s.size, () => 0);
    await database.run('recordings.finish', { id: r.id, status: 'interrupted', durationMs: null, sizeBytes: size });
  }
}
