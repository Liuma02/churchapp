import type { ReceiverControl, PhoneStatus } from '@studio/shared';
import { CHANNELS } from '../../../../packages/shared/src/channels';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { relayPorts } from './ports';

relayPorts();
const api = {
  ready: (): void => ipcRenderer.send(CHANNELS.receiverReady),
  status: (phones: PhoneStatus[]): void => ipcRenderer.send(CHANNELS.receiverStatus, phones),
  onControl: (listener: (message: { phoneId: number; control: ReceiverControl }) => void): void => { ipcRenderer.on(CHANNELS.receiverControl, (_event: IpcRendererEvent, message: { phoneId: number; control: ReceiverControl }) => listener(message)); },
};
export type ReceiverApi = typeof api;
contextBridge.exposeInMainWorld('studioReceiver', api);
