import type { BrowserWindow, WebPreferences } from 'electron';
import { join } from 'node:path';

type PageName = 'operator' | 'output' | 'engine' | 'receiver';

export const securePreferences = (preload: PageName): WebPreferences => ({
  preload: join(__dirname, `../preload/${preload}.js`),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
  spellcheck: false,
});

/** Loads a page from the dev server while developing and from the built files otherwise. */
export function loadPage(window: BrowserWindow, page: 'index' | 'output' | 'engine' | 'receiver'): void {
  const dev = process.env.ELECTRON_RENDERER_URL;
  const loading = dev ? window.loadURL(`${dev}/${page}.html`) : window.loadFile(join(__dirname, `../renderer/${page}.html`));
  loading.catch((error: unknown) => { if (!window.isDestroyed()) console.error(`[window] ${page} failed to load`, error); });
}
