// Entry point of the database process (an Electron utility process). All SQL runs here,
// so neither the main thread nor the interface ever waits on SQLite.
import { DatabaseError, DatabaseService } from '@studio/database';
import type { Result } from '@studio/shared';
import type { WorkerConfig, WorkerMessage, WorkerRequest } from './protocol';

const port = process.parentPort;
const send = (message: WorkerMessage): void => port.postMessage(message);
const config = JSON.parse(process.argv[2] ?? '{}') as WorkerConfig;

function toFailure(error: unknown): Result<never> {
  if (error instanceof DatabaseError) return { ok: false, error: { code: error.code, message: error.message } };
  console.error('[database]', error);
  const code = (error as { code?: string }).code ?? 'DATABASE_ERROR';
  const message = code === 'SQLITE_FULL' ? 'The disk is full, so the change was not saved.'
    : code.startsWith('SQLITE_BUSY') ? 'The database is in use by another program. Try again.'
    : 'The database could not complete that request.';
  return { ok: false, error: { code, message } };
}

let service: DatabaseService;
try {
  service = new DatabaseService({
    ...config,
    onProgress: (p) => send({ type: 'phase', phase: { phase: 'importing', ...p } }),
  });
  send({ type: 'phase', phase: { phase: 'ready' } });
} catch (error) {
  console.error('[database] start failed', error);
  send({ type: 'phase', phase: { phase: 'error', message: error instanceof Error ? error.message : String(error) } });
}

async function handle(request: WorkerRequest): Promise<unknown> {
  switch (request.type) {
    case 'run': return service.run(request.operation, request.input as never);
    case 'backup': return service.backup(request.path, request.files).then(() => null);
    case 'restore': return service.restore(request.path);
    case 'import': return service.importBible(request.path, (progress) => send({ type: 'progress', progress }));
    case 'shutdown': service.close(); return null;
  }
}

port.on('message', ({ data }: { data: WorkerRequest }) => {
  void (async () => {
    let result: Result<unknown>;
    try {
      if (!service) throw new DatabaseError('NOT_READY', 'The database did not start.');
      result = { ok: true, data: await handle(data) };
    } catch (error) { result = toFailure(error); }
    send({ type: 'result', id: data.id, result });
  })();
});
