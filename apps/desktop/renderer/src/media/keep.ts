/**
 * Every message from main is a new copy. This keeps the parts that did not change, so that a camera moving ten times
 * a second does not make everything else on the picture work itself out again.
 */
export function keep<T>(old: unknown, next: T): T {
  if (Object.is(old, next) || typeof old !== 'object' || typeof next !== 'object' || !old || !next || Array.isArray(old) !== Array.isArray(next)) return next;
  const [before, after] = [old as Record<string, unknown>, next as Record<string, unknown>];
  const keys = Object.keys(after);
  let same = keys.length === Object.keys(before).length;
  const made: Record<string, unknown> | unknown[] = Array.isArray(next) ? [] : {};
  for (const key of keys) {
    const value = keep(before[key], after[key]);
    (made as Record<string, unknown>)[key] = value;
    if (!Object.is(value, before[key]) || !(key in before)) same = false;
  }
  return (same ? old : made) as T;
}
