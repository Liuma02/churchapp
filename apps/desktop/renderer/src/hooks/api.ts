import type { DbInput, DbOperation, DbOutputs, Result } from '@studio/shared';

export class StudioError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export function unwrap<T>(result: Result<T>): T {
  if (result.ok) return result.data;
  throw new StudioError(result.error.code, result.error.message);
}

/** Runs one database operation and throws a readable error when it fails. */
export async function call<K extends DbOperation>(operation: K, ...input: undefined extends DbInput<K> ? [] : [DbInput<K>]): Promise<DbOutputs[K]> {
  return unwrap(await window.studio.db(operation, input[0] as DbInput<K>));
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
