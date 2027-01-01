import type { Settings } from '@studio/shared';
import { BrowserWindow } from 'electron';
import { loadPage, securePreferences } from './common';

const TITLE_BAR_HEIGHT = 36;
const TITLE_BAR = {
  charcoal: { color: '#131416', symbolColor: '#a7abb1' },
  midnight: { color: '#060607', symbolColor: '#9a9ea5' },
  light: { color: '#d9dbde', symbolColor: '#3a3d42' },
} as const;

/** Keeps the Windows caption buttons in the application's colours. */
export function styleTitleBar(window: BrowserWindow, appearance: Settings['appearance']): void {
  if (!window.isDestroyed()) window.setTitleBarOverlay({ ...TITLE_BAR[appearance], height: TITLE_BAR_HEIGHT - 1 });
}

export function createOperatorWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: 'Production Studio',
    width: 1340, height: 740, minWidth: 1024, minHeight: 620,
    show: false,
    backgroundColor: '#17181a',
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...TITLE_BAR.charcoal, height: TITLE_BAR_HEIGHT - 1 },
    webPreferences: securePreferences('operator'),
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[operator] renderer ended:', details.reason);
    if (details.reason !== 'clean-exit' && !window.isDestroyed()) window.webContents.reload();
  });
  loadPage(window, 'index');
  return window;
}
