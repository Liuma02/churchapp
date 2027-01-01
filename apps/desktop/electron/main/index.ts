import { CHANNELS, settingsSchema } from '@studio/shared';
import { app, BrowserWindow, Menu, MessageChannelMain, powerSaveBlocker, session, type WebContents } from 'electron';
import type { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import { PhoneManager } from '../phones/manager';
import { DatabaseClient } from '../services/databaseClient';
import { Engine } from '../services/engine';
import { Locations } from '../services/locations';
import { MEDIA_SCHEME, MediaLibrary, registerMediaScheme } from '../services/mediaLibrary';
import { ProductionController } from '../services/production';
import { OutputController } from '../services/outputController';
import { ThemeStore } from '../services/themes';
import { createOperatorWindow } from '../windows/operatorWindow';
import { registerIpc } from './ipc';

app.setName('Production Studio');
// Automated tests use their own data folder, so they never touch real data.
const dataPath = process.env.PRODUCTION_STUDIO_DATA_DIR ? resolve(process.env.PRODUCTION_STUDIO_DATA_DIR) : join(app.getPath('appData'), 'ProductionStudio');
app.setPath('userData', dataPath);
registerMediaScheme();
// Phones on the same network connect by address. Hiding addresses behind made-up names, which protects people
// browsing the web, would stop that where the network does not pass on such names.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

const resources = app.isPackaged ? join(process.resourcesPath, 'resources') : join(__dirname, '../../../../resources');
const devServer = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;

let operator: BrowserWindow | null = null;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (operator?.isMinimized()) operator.restore();
    operator?.focus();
  });
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => { if (url !== contents.getURL()) event.preventDefault(); });
  });
  void app.whenReady().then(start).catch((error: unknown) => {
    console.error('[main] startup failed', error);
    app.exit(1);
  });
}

async function start(): Promise<void> {
  // The application is local only: every network request is refused, except to the dev server.
  const allowed = devServer ? [new URL(devServer).host] : [];
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    const local = ['file:', 'data:', 'blob:', 'devtools:', 'chrome-extension:', `${MEDIA_SCHEME}:`].includes(url.protocol) || allowed.includes(url.host);
    if (!local) console.warn('[network] refused', url.origin);
    callback({ cancel: !local });
  });
  // Cameras, microphones and the choice of speaker, for this application's own pages only.
  const ownPage = (url: string | undefined): boolean => url !== undefined && (url.startsWith('file:') || (devServer !== undefined && url.startsWith(devServer)));
  const permitted = ['media', 'speaker-selection'];
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(ownPage(contents.getURL()) && (permitted.includes(permission) || (permission === 'display-capture' && engine.isEngine(contents)))));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => permitted.includes(permission) && (contents === null || ownPage(contents.getURL())));
  // The engine may capture itself, to record the programme. Nothing else may capture anything.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (request.frame && engine.window && request.frame === engine.window.webContents.mainFrame) callback({ video: request.frame });
    else callback({});
  });
  if (!devServer) Menu.setApplicationMenu(null);

  const locations = new Locations(dataPath, { database: join(dataPath, 'database'), recordings: process.env.PRODUCTION_STUDIO_DATA_DIR ? join(dataPath, 'recordings') : join(app.getPath('videos'), 'Production Studio') });
  const settings = { current: settingsSchema.parse({}) };
  const themes = new ThemeStore(join(resources, 'themes'), join(dataPath, 'themes'));
  await themes.load();
  const database = new DatabaseClient(join(__dirname, 'database.js'), { bundledBible: join(resources, 'bible', 'kjv.json') }, () => ({ directory: locations.database, mustExist: locations.isCustom('database') }));
  const production = new ProductionController();
  const output = new OutputController(themes, () => settings.current, production);
  const recordingFiles = new Map<number, string>();
  const detector: Record<string, string> = {
    'detector.wasm': app.isPackaged ? join(resources, 'people', 'vision_wasm_module_internal.wasm') : join(resources, '../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_module_internal.wasm'),
    'model.tflite': join(resources, 'people', 'efficientdet_lite0.tflite'),
  };
  const media = new MediaLibrary(join(dataPath, 'media'), (host, name) => {
    if (host === 'people') return Object.hasOwn(detector, name) ? detector[name]! : null;
    const id = Number(name);
    if (host === 'recording') return recordingFiles.get(id) ?? null;
    const item = host === 'library' ? production.library.media.find((m) => m.id === id) : undefined;
    return item ? media.path(item) : null;
  });
  media.serve();
  const engine = new Engine({ production, database, settings: () => settings.current, frame: () => output.frame(), recordingsFolder: () => locations.recordings, virtualCameraWorker: join(__dirname, 'virtualCamera.js') });
  // Tests choose their own port, so that copies running side by side do not collide.
  const phones = new PhoneManager({ worker: join(__dirname, 'phones.js'), page: join(resources, 'phone'), identity: join(dataPath, 'phone-identity.bin') }, database, Number(process.env.PRODUCTION_STUDIO_PHONE_PORT) || 47800, process.env.PRODUCTION_STUDIO_PHONE_HOST ?? '0.0.0.0');

  // Windows would otherwise turn the screen off in the middle of a service, which stops pictures and sound.
  let awake: number | null = null;
  const keepAwake = (): void => {
    const { recording, virtualCamera } = production.state;
    const busy = output.getState().window !== 'closed' || [recording, virtualCamera].some((a) => a.status === 'on' || a.status === 'starting') || phones.getState().phones.some((p) => p.status === 'connected');
    if (busy && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
    else if (!busy && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
  };
  for (const source of [production, output, phones]) (source as EventEmitter<{ state: [unknown] }>).on('state', keepAwake);
  production.on('library', (library) => phones.setSync(library.audio));
  production.on('state', () => { output.refresh(); engine.sync(); });
  output.on('state', () => engine.sync());
  /** Gives a page its own line to the phone receiver, for encoded video. */
  const connectFeed = (contents: WebContents | null | undefined): void => {
    if (!phones.receiver || !contents || contents.isDestroyed()) return;
    const { port1, port2 } = new MessageChannelMain();
    phones.receiver.port('feed', port1);
    contents.postMessage(CHANNELS.port, 'phones', [port2]);
  };
  phones.on('receiver', () => { for (const c of [operator?.webContents, output.webContents, engine.window?.webContents]) connectFeed(c); });

  registerIpc({ database, output, themes, settings, production, engine, media, phones, locations, recordingFiles, connectFeed, operator: () => operator, paths: { data: dataPath } });
  database.start();

  operator = createOperatorWindow();
  operator.webContents.on('did-finish-load', () => connectFeed(operator?.webContents));
  operator.on('closed', () => { operator = null; app.quit(); });

  let stopped = false;
  app.on('before-quit', (event) => {
    if (stopped) return;
    event.preventDefault();
    void engine.dispose().then(() => { output.dispose(); phones.dispose(); return database.stop(); }).finally(() => { stopped = true; app.quit(); });
  });
}

app.on('window-all-closed', () => app.quit());
