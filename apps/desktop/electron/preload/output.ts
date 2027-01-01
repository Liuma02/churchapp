import type { OutputFrame } from '@studio/shared';
import { CHANNELS } from '../../../../packages/shared/src/channels';
import { relayPorts } from './ports';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

relayPorts();
// The output page can announce that it is ready and receive frames. It has no other access.
const api = {
  ready: (): void => ipcRenderer.send(CHANNELS.outputReady),
  onFrame: (listener: (frame: OutputFrame) => void): (() => void) => {
    const wrapped = (_event: IpcRendererEvent, frame: OutputFrame): void => listener(frame);
    ipcRenderer.on(CHANNELS.outputFrame, wrapped);
    return () => ipcRenderer.removeListener(CHANNELS.outputFrame, wrapped);
  },
};
export type OutputApi = typeof api;
contextBridge.exposeInMainWorld('studioOutput', api);
