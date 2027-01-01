import type { BackupFile, ImportProgress, ImportResult } from '@studio/database';
import type { DatabasePhase, DbInput, DbOperation, DbOutputs, Result } from '@studio/shared';
import { utilityProcess, type UtilityProcess } from 'electron';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkerConfig, WorkerMessage, WorkerRequest } from '../workers/protocol';

const TIMEOUT_MS = 30_000;
const LONG_TIMEOUT_MS = 180_000;
const MAX_RESTARTS = 3;

interface Pending { resolve: (result: Result<unknown>) => void; timer: NodeJS.Timeout }
type Unsent = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

/** The main process's only route to the databases. Restarts the process if it crashes. */
export class DatabaseClient extends EventEmitter<{ phase: [DatabasePhase]; progress: [ImportProgress] }> {
  phase: DatabasePhase = { phase: 'starting' };
  private child: UtilityProcess | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private restarts = 0;
  private stopping = false;

  constructor(private readonly entry: string, private readonly config: Omit<WorkerConfig, 'directory'>, private readonly location: () => { directory: string; mustExist: boolean }) { super(); }

  start(): void {
    this.setPhase({ phase: 'starting' });
    const { directory, mustExist } = this.location();
    // Without this check, a chosen drive that is unplugged would be answered with new, empty databases.
    if (mustExist && !existsSync(join(directory, 'application.db'))) {
      this.setPhase({ phase: 'error', message: `The databases are kept in ${directory}, which cannot be reached. Connect that drive and try again.` });
      return;
    }
    const child = utilityProcess.fork(this.entry, [JSON.stringify({ ...this.config, directory })], { serviceName: 'Production Studio Database', stdio: 'inherit' });
    this.child = child;
    child.on('message', (message: WorkerMessage) => {
      if (message.type === 'phase') {
        if (message.phase.phase === 'ready') this.restarts = 0;
        this.setPhase(message.phase);
      } else if (message.type === 'progress') this.emit('progress', message.progress);
      else this.settle(message.id, message.result);
    });
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      for (const id of [...this.pending.keys()]) this.settle(id, { ok: false, error: { code: 'PROCESS_ENDED', message: 'The database process stopped before it could finish. Try again.' } });
      if (this.stopping) return;
      console.error(`[database] process ended with code ${code}`);
      this.restarts += 1;
      if (this.restarts <= MAX_RESTARTS) setTimeout(() => { if (!this.stopping && !this.child) this.start(); }, 250 * this.restarts);
      else this.setPhase({ phase: 'error', message: 'The database process keeps stopping.' });
    });
  }

  /** Starts again after a failure the operator has seen. */
  retry(): void {
    if (this.phase.phase !== 'error') return;
    this.restarts = 0;
    const old = this.child;
    this.child = null;
    old?.kill();
    this.start();
  }

  run<K extends DbOperation>(operation: K, input: DbInput<K>): Promise<Result<DbOutputs[K]>> {
    return this.request({ type: 'run', operation, input }) as Promise<Result<DbOutputs[K]>>;
  }
  backup(path: string, files: BackupFile[]): Promise<Result<null>> { return this.request({ type: 'backup', path, files }, LONG_TIMEOUT_MS) as Promise<Result<null>>; }
  restore(path: string): Promise<Result<{ previous: string; files: BackupFile[] }>> { return this.request({ type: 'restore', path }, LONG_TIMEOUT_MS) as Promise<Result<{ previous: string; files: BackupFile[] }>>; }
  importBible(path: string): Promise<Result<ImportResult>> { return this.request({ type: 'import', path }, LONG_TIMEOUT_MS) as Promise<Result<ImportResult>>; }

  /** Closes both databases, runs `action` on the closed files, and opens whatever location is then current. */
  async whileClosed(action: () => Promise<void>): Promise<void> {
    const child = this.child;
    if (child && this.phase.phase === 'ready') await this.request({ type: 'shutdown' }, 10_000);
    this.child = null;
    if (child) await new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.kill(); setTimeout(resolve, 3000); });
    for (const id of [...this.pending.keys()]) this.settle(id, { ok: false, error: { code: 'PROCESS_ENDED', message: 'The databases are being moved. Try again.' } });
    try { await action(); } finally { this.restarts = 0; this.start(); }
  }
  /** Resolves when the databases are open, or with the reason they are not. */
  settled(): Promise<DatabasePhase> {
    return new Promise((resolve) => {
      const check = (phase: DatabasePhase): void => { if (phase.phase === 'ready' || phase.phase === 'error') { this.off('phase', check); resolve(phase); } };
      this.on('phase', check);
      check(this.phase);
    });
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (this.child && this.phase.phase === 'ready') await this.request({ type: 'shutdown' }, 3000);
    this.child?.kill();
  }

  private request(message: Unsent, timeout = TIMEOUT_MS): Promise<Result<unknown>> {
    const child = this.child;
    if (!child || this.phase.phase !== 'ready') {
      return Promise.resolve({ ok: false, error: { code: 'NOT_READY', message: 'The database is still starting.' } });
    }
    return new Promise((resolve) => {
      const id = this.nextId++;
      const timer = setTimeout(() => this.settle(id, { ok: false, error: { code: 'TIMEOUT', message: 'The database took too long to answer.' } }), timeout);
      this.pending.set(id, { resolve, timer });
      child.postMessage({ ...message, id });
    });
  }

  private settle(id: number, result: Result<unknown>): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    pending.resolve(result);
  }

  private setPhase(phase: DatabasePhase): void {
    this.phase = phase;
    this.emit('phase', phase);
  }
}
