import { BrowserWindow, type MessagePortMain, type WebContents } from 'electron';
import { CHANNELS } from '@studio/shared';
import { loadPage, securePreferences } from './common';

export interface HiddenWindow {
  webContents: WebContents;
  send(channel: string, payload: unknown): void;
  /** Hands a message port to the page, which receives it as a window message. */
  port(name: string, port: MessagePortMain): void;
  resize(width: number, height: number): void;
  destroy(): void;
}

/** A page that works without being seen: the engine, which mixes and records, and the phone receiver. */
export function createHiddenWindow(page: 'engine' | 'receiver', size: { width: number; height: number }, onCrashed: () => void): HiddenWindow {
  const window = new BrowserWindow({
    ...size, useContentSize: true, enableLargerThanScreen: true, show: false, frame: false, skipTaskbar: true, focusable: false, backgroundColor: '#000000',
    title: page === 'engine' ? 'Production Studio Engine' : 'Production Studio Receiver',
    webPreferences: { ...securePreferences(page), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  let closed = false;
  window.webContents.on('render-process-gone', (_event, details) => {
    if (closed || details.reason === 'clean-exit') return;
    closed = true;
    window.destroy();
    onCrashed();
  });
  loadPage(window, page);
  return {
    webContents: window.webContents,
    send: (channel, payload) => { if (!closed) window.webContents.send(channel, payload); },
    port: (name, port) => { if (!closed) window.webContents.postMessage(CHANNELS.port, name, [port]); },
    resize: (width, height) => { if (!closed) window.setContentSize(width, height); },
    destroy: () => { if (!closed) { closed = true; window.destroy(); } },
  };
}
