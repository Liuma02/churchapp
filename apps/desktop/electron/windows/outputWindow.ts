import type { OutputCommand } from '@studio/shared';
import { BrowserWindow, type Display, type WebContents } from 'electron';
import { loadPage, securePreferences } from './common';

export interface OutputWindow {
  webContents: WebContents;
  moveTo(display: Display, mode: 'fullscreen' | 'windowed'): void;
  destroy(): void;
}
interface Handlers { onClosed(): void; onCrashed(): void; onKey(command: OutputCommand): void; onEscape(): void }

const KEYS: Readonly<Record<string, OutputCommand['type'] & ('NEXT_SLIDE' | 'PREVIOUS_SLIDE')>> = {
  PageDown: 'NEXT_SLIDE', ArrowRight: 'NEXT_SLIDE', ArrowDown: 'NEXT_SLIDE', ' ': 'NEXT_SLIDE',
  PageUp: 'PREVIOUS_SLIDE', ArrowLeft: 'PREVIOUS_SLIDE', ArrowUp: 'PREVIOUS_SLIDE',
};

function windowedBounds({ workArea }: Display): Electron.Rectangle {
  const width = Math.min(960, Math.round(workArea.width * 0.6));
  const height = Math.round((width * 9) / 16);
  return { x: workArea.x + workArea.width - width - 24, y: workArea.y + workArea.height - height - 24, width, height };
}

/** A bare window with nothing but the slide. It takes no input except slide keys and Escape. */
export function createOutputWindow(display: Display, mode: 'fullscreen' | 'windowed', handlers: Handlers): OutputWindow {
  const window = new BrowserWindow({
    title: 'Production Studio Output',
    ...(mode === 'fullscreen' ? display.bounds : windowedBounds(display)),
    show: false, frame: false, backgroundColor: '#000000', autoHideMenuBar: true, minimizable: false, skipTaskbar: false,
    webPreferences: { ...securePreferences('output'), backgroundThrottling: false },
  });
  const apply = (target: Display, m: 'fullscreen' | 'windowed'): void => {
    if (window.isFullScreen()) window.setFullScreen(false);
    window.setBounds(m === 'fullscreen' ? target.bounds : windowedBounds(target));
    if (m === 'fullscreen') window.setFullScreen(true);
  };
  window.once('ready-to-show', () => {
    if (window.isDestroyed()) return;
    window.showInactive(); // the operator keeps typing in the main window
    apply(display, mode);
  });
  window.on('closed', () => handlers.onClosed());
  window.webContents.on('render-process-gone', (_event, details) => { if (details.reason !== 'clean-exit') handlers.onCrashed(); });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const type = KEYS[input.key];
    if (type) { event.preventDefault(); handlers.onKey({ type }); }
    else if (input.key === 'Escape') { event.preventDefault(); handlers.onEscape(); }
  });
  loadPage(window, 'output');
  return { webContents: window.webContents, moveTo: apply, destroy: () => { if (!window.isDestroyed()) window.destroy(); } };
}
