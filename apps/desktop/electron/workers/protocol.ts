import type { BackupFile, ImportProgress } from '@studio/database';
import type { DatabasePhase, DbOperation, Result } from '@studio/shared';

/** Messages between the main process and the database process. */
export type WorkerRequest =
  | { type: 'run'; id: number; operation: DbOperation; input: unknown }
  | { type: 'backup'; id: number; path: string; files: BackupFile[] }
  | { type: 'restore'; id: number; path: string }
  | { type: 'import'; id: number; path: string }
  | { type: 'shutdown'; id: number };
export type WorkerMessage =
  | { type: 'phase'; phase: DatabasePhase }
  | { type: 'progress'; progress: ImportProgress }
  | { type: 'result'; id: number; result: Result<unknown> };
export interface WorkerConfig { directory: string; bundledBible: string }
