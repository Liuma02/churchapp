import type { EngineCommand, EngineEvent } from '@studio/shared';
import { CHANNELS } from '../../../../packages/shared/src/channels';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { relayPorts } from './ports';

relayPorts();
const api = {
  ready: (): void => ipcRenderer.send(CHANNELS.engineReady),
  onCommand: (listener: (command: EngineCommand) => void): void => { ipcRenderer.on(CHANNELS.engineCommand, (_event: IpcRendererEvent, command: EngineCommand) => listener(command)); },
  event: (event: EngineEvent): void => ipcRenderer.send(CHANNELS.engineEvent, event),
  chunk: (data: ArrayBuffer): void => ipcRenderer.send(CHANNELS.engineChunk, new Uint8Array(data)),
};
export type EngineApi = typeof api;
contextBridge.exposeInMainWorld('studioEngine', api);
