import { ipcRenderer } from 'electron';
import { CHANNELS } from '../../../../packages/shared/src/channels';

/** Ports cannot cross the context bridge, so they reach the page as a window message. */
export function relayPorts(): void {
  ipcRenderer.on(CHANNELS.port, (event, name: string) => window.postMessage({ studioPort: name }, '*', event.ports as unknown as Transferable[]));
}
