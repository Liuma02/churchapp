type Listener = (port: MessagePort) => void;
const listeners = new Map<string, Listener>();
const early = new Map<string, MessagePort>();

// The preload script hands ports over as window messages; only this window's own messages are accepted.
window.addEventListener('message', (event) => {
  const name = (event.data as { studioPort?: unknown } | null)?.studioPort;
  const port = event.ports[0];
  if (event.source !== window || typeof name !== 'string' || !port) return;
  const listener = listeners.get(name);
  if (listener) listener(port); else early.set(name, port);
});

/** Calls back with every port of this name, including one that arrived before anyone was listening. */
export function onPort(name: string, listener: Listener): void {
  listeners.set(name, listener);
  const waiting = early.get(name);
  if (waiting) { early.delete(name); listener(waiting); }
}
