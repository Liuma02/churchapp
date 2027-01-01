import {
  CHANNELS, dbOperationSchemas, internalOperationSchemas, outputCommandSchema, phoneCommandSchema, phoneIdOf, productionCommandSchema, productionOperationSchemas, settingsSchema, themeIdSchema, themeSchema,
  type AppInfo, type DbOperation, type DisplayInfo, type EngineEvent, type PhoneStatus, type ProductionLibrary, type Result, type Settings,
} from '@studio/shared';
import { app, clipboard, dialog, ipcMain, screen, shell, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { access } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { PhoneManager } from '../phones/manager';
import type { Engine } from '../services/engine';
import type { Locations } from '../services/locations';
import { MEDIA_EXTENSIONS, type MediaLibrary } from '../services/mediaLibrary';
import { copyDatabases, holdsDatabases } from '../services/moveDatabases';
import type { ProductionController } from '../services/production';
import { closeInterrupted } from '../services/recordings';
import type { DatabaseClient } from '../services/databaseClient';
import type { OutputController } from '../services/outputController';
import type { ThemeStore } from '../services/themes';
import { styleTitleBar } from '../windows/operatorWindow';

export interface Services {
  database: DatabaseClient;
  output: OutputController;
  themes: ThemeStore;
  settings: { current: Settings };
  operator: () => BrowserWindow | null;
  production: ProductionController;
  engine: Engine;
  media: MediaLibrary;
  phones: PhoneManager;
  locations: Locations;
  recordingFiles: Map<number, string>;
  connectFeed: (contents: WebContents) => void;
  paths: { data: string };
}

const failure = (code: string, error: unknown): Result<never> => ({ ok: false, error: { code, message: error instanceof Error ? error.message : String(error) } });

export function registerIpc(services: Services): void {
  const { database, output, themes, settings, production, engine, media, phones, locations, recordingFiles, paths } = services;
  const toOperator = (channel: string, payload: unknown): void => {
    const window = services.operator();
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
  };
  /** Only the top frame of the operator window may call these; anything else is refused. */
  const handle = (channel: string, listener: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      const window = services.operator();
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) return failure('FORBIDDEN', 'This window may not do that.');
      return listener(...args);
    });
  };

  const applySettings = (next: Settings): void => {
    const previous = settings.current;
    settings.current = next;
    if (previous.outputDisplayId !== next.outputDisplayId || previous.outputMode !== next.outputMode) output.reposition();
    output.refresh();
    engine.sync();
    void phones.setEnabled(next.phonesEnabled);
    const window = services.operator();
    if (window) styleTitleBar(window, next.appearance);
  };

  handle(CHANNELS.db, async (operation, input) => {
    if (typeof operation !== 'string' || !Object.hasOwn(dbOperationSchemas, operation)) return failure('UNKNOWN_OPERATION', 'Unknown operation');
    if (Object.hasOwn(internalOperationSchemas, operation)) return failure('FORBIDDEN', 'This window may not do that.');
    const key = operation as DbOperation;
    const parsed = dbOperationSchemas[key].safeParse(input);
    if (!parsed.success) return failure('INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid input');
    const result = await database.run(key, input as never);
    if (key === 'settings.update' && result.ok) applySettings(settingsSchema.parse(result.data));
    if (result.ok && Object.hasOwn(productionOperationSchemas, key) && !key.startsWith('recordings.')) {
      production.setLibrary(result.data as ProductionLibrary);
      if (key === 'cameras.save') configurePhone(parsed.data as { deviceId: string; size: string; frameRate: number });
    }
    return result;
  });
  // The settings are read once the database is ready, and applied to both windows.
  const loadSettings = async (): Promise<void> => {
    const stored = await database.run('settings.get', undefined);
    if (stored.ok) applySettings(stored.data);
  };
  const loadLibrary = async (): Promise<void> => {
    const library = await database.run('production.library', undefined);
    if (library.ok) production.setLibrary(library.data);
  };
  const loadRecordings = async (): Promise<void> => {
    const list = await database.run('recordings.list', undefined);
    if (!list.ok) return;
    recordingFiles.clear();
    for (const r of list.data) recordingFiles.set(r.id, r.path);
    toOperator(CHANNELS.recordingsChanged, null);
  };
  /** A phone camera's size and rate are set on the phone. */
  const configurePhone = (camera: { deviceId: string; size: string; frameRate: number }): void => {
    const phoneId = phoneIdOf(camera.deviceId);
    const [width, height] = camera.size.split('x').map(Number) as [number, number];
    if (phoneId !== null) phones.control(phoneId, { type: 'configure', width, height, frameRate: camera.frameRate });
  };
  let started = false;
  database.on('phase', (phase) => { if (phase.phase !== 'ready') return;
    void (async () => {
      await loadLibrary();
      await loadSettings();
      if (!started) { started = true; await closeInterrupted(database); }
      await loadRecordings();
    })();
  });
  handle(CHANNELS.dbPhaseGet, () => database.phase);
  handle(CHANNELS.dbRetry, () => database.retry());
  database.on('phase', (phase) => toOperator(CHANNELS.dbPhase, phase));

  handle(CHANNELS.outputCommand, (command) => {
    const parsed = outputCommandSchema.safeParse(command);
    return parsed.success ? { ok: true, data: output.handle(parsed.data) } : failure('INVALID_COMMAND', parsed.error.issues[0]?.message ?? 'Invalid command');
  });
  handle(CHANNELS.outputOpen, () => output.open());
  handle(CHANNELS.outputClose, () => output.close());
  handle(CHANNELS.outputGetState, () => output.getState());
  output.on('state', (state) => toOperator(CHANNELS.outputState, state));
  ipcMain.on(CHANNELS.outputReady, (event: IpcMainEvent) => { if (output.isOutput(event.sender)) { output.ready(event.sender); services.connectFeed(event.sender); } });

  const displays = (): DisplayInfo[] => {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: d.label || `Display ${i + 1}`, width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor), primary: d.id === primary }));
  };
  const displaysChanged = (): void => toOperator(CHANNELS.displaysChanged, displays());
  screen.on('display-added', displaysChanged);
  screen.on('display-removed', displaysChanged);
  screen.on('display-metrics-changed', displaysChanged);
  handle(CHANNELS.displays, displays);

  handle(CHANNELS.appInfo, (): AppInfo => ({
    version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    platform: `${process.getSystemVersion()} ${process.arch}`, dataPath: paths.data, databasePath: locations.database, recordingsPath: locations.recordings,
  }));
  handle(CHANNELS.reveal, (which) => { void shell.openPath(which === 'database' ? locations.database : which === 'recordings' ? locations.recordings : paths.data); });
  handle(CHANNELS.copy, (text) => { if (typeof text === 'string') clipboard.writeText(text.slice(0, 200_000)); });

  handle(CHANNELS.themesList, () => themes.list());
  handle(CHANNELS.themesSave, async (theme) => {
    const parsed = themeSchema.safeParse(theme);
    if (!parsed.success) return failure('INVALID_THEME', parsed.error.issues[0]?.message ?? 'Invalid theme');
    try { const data = await themes.save(parsed.data); output.refresh(); return { ok: true, data }; } catch (error) { return failure('THEME_FAILED', error); }
  });
  handle(CHANNELS.themesDelete, async (id) => {
    const parsed = themeIdSchema.safeParse(id);
    if (!parsed.success) return failure('INVALID_THEME', 'Invalid theme');
    try { const data = await themes.remove(parsed.data); output.refresh(); return { ok: true, data }; } catch (error) { return failure('THEME_FAILED', error); }
  });

  // File paths always come from a system dialog, never from the interface.
  const pickFile = async (name: string, extension: string): Promise<string | null> => {
    const result = await dialog.showOpenDialog(services.operator()!, { properties: ['openFile'], filters: [{ name, extensions: [extension] }] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  };
  const cancelled = { ok: true, data: null } as const;
  handle(CHANNELS.backupCreate, async () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const chosen = await dialog.showSaveDialog(services.operator()!, { defaultPath: join(app.getPath('documents'), `Production Studio backup ${stamp}.psbackup`), filters: [{ name: 'Production Studio backup', extensions: ['psbackup'] }] });
    if (chosen.canceled || !chosen.filePath) return cancelled;
    const files = themes.list().filter((t) => !t.builtIn).map((t) => ({ name: `${t.theme.id}.json`, content: JSON.stringify(t.theme) }));
    const result = await database.backup(chosen.filePath, files);
    return result.ok ? { ok: true, data: chosen.filePath } : result;
  });
  handle(CHANNELS.backupRestore, async () => {
    const path = await pickFile('Production Studio backup', 'psbackup');
    if (!path) return cancelled;
    const result = await database.restore(path);
    if (!result.ok) return result;
    for (const file of result.data.files) {
      const theme = themeSchema.safeParse(JSON.parse(file.content));
      if (theme.success) await themes.save(theme.data).catch((error: unknown) => console.error('[backup] a theme was not restored', error));
    }
    await loadLibrary();
    await loadSettings();
    await loadRecordings();
    return { ok: true, data: path };
  });
  handle(CHANNELS.importBible, async () => {
    const path = await pickFile('Bible dataset', 'json');
    if (!path) return cancelled;
    const result = await database.importBible(path);
    return result.ok ? { ok: true, data: { status: result.data.status, verses: result.data.report.verses, translation: result.data.report.translation } } : result;
  });

  // Production
  handle(CHANNELS.productionGetState, () => production.state);
  production.on('state', (state) => toOperator(CHANNELS.productionState, state));
  production.on('library', (library) => toOperator(CHANNELS.productionLibrary, library));
  handle(CHANNELS.productionCommand, async (input) => {
    const parsed = productionCommandSchema.safeParse(input);
    if (!parsed.success) return failure('INVALID_COMMAND', parsed.error.issues[0]?.message ?? 'Invalid command');
    const command = parsed.data;
    switch (command.type) {
      case 'START_RECORDING': await engine.startRecording(); break;
      case 'STOP_RECORDING': engine.stopRecording(); break;
      case 'START_VIRTUAL_CAMERA': await engine.startVirtualCamera(); break;
      case 'STOP_VIRTUAL_CAMERA': engine.stopVirtualCamera(); break;
      case 'PREPARE_FOLLOWING': engine.prepareFollowing(command.cameraId); break;
      case 'WATCH_AUDIO': engine.watch(command.watching); break;
      default:
        production.handle(command);
        // A projector shows the scene at once. With a single screen, the operator opens the output if it is wanted.
        if (command.type === 'TAKE' && production.state.program !== null && output.hasOwnDisplay) output.open();
    }
    return { ok: true, data: production.state };
  });

  // The engine page
  const fromEngine = (channel: string, listener: (payload: unknown, sender: WebContents) => void): void => {
    ipcMain.on(channel, (event: IpcMainEvent, payload: unknown) => { if (engine.isEngine(event.sender)) listener(payload, event.sender); });
  };
  fromEngine(CHANNELS.engineReady, (_, sender) => { engine.onReady(); services.connectFeed(sender); });
  fromEngine(CHANNELS.engineEvent, (event) => engine.onEvent(event as EngineEvent));
  fromEngine(CHANNELS.engineChunk, (chunk) => { if (chunk instanceof Uint8Array) engine.onChunk(chunk); });
  engine.on('levels', (levels) => toOperator(CHANNELS.audioLevels, levels));
  engine.on('recordings', () => void loadRecordings());

  handle(CHANNELS.mediaImport, async () => {
    const all = [...MEDIA_EXTENSIONS.image, ...MEDIA_EXTENSIONS.video, ...MEDIA_EXTENSIONS.audio];
    const chosen = await dialog.showOpenDialog(services.operator()!, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images, video and audio', extensions: all }] });
    if (chosen.canceled || chosen.filePaths.length === 0) return cancelled;
    const problems: string[] = [];
    let added = 0;
    for (const path of chosen.filePaths) {
      try {
        const copied = await media.copyIn(path);
        const saved = await database.run('media.add', copied);
        if (!saved.ok) { await media.remove(copied); throw new Error(saved.error.message); }
        production.setLibrary(saved.data);
        added += 1;
      } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
    }
    return { ok: true, data: { added, problems } };
  });
  handle(CHANNELS.mediaDelete, async (id) => {
    const item = production.library.media.find((m) => m.id === id);
    if (!item) return failure('NOT_FOUND', 'That file no longer exists.');
    const removed = await database.run('media.remove', { id: item.id });
    if (!removed.ok) return removed;
    production.setLibrary(removed.data);
    await media.remove(item).catch((error: unknown) => console.error('[media] the file could not be removed', error));
    return cancelled;
  });
  handle(CHANNELS.recordingReveal, (id) => {
    const path = recordingFiles.get(Number(id));
    if (!path) return failure('NOT_FOUND', 'That recording no longer exists.');
    shell.showItemInFolder(path);
    return cancelled;
  });
  handle(CHANNELS.recordingDelete, async (id) => {
    const path = recordingFiles.get(Number(id));
    if (!path) return failure('NOT_FOUND', 'That recording no longer exists.');
    if (production.state.recording.status !== 'off' && production.state.recording.status !== 'error' && [...recordingFiles.keys()].sort((a, b) => b - a)[0] === id) return failure('BUSY', 'That recording is still running.');
    try { await shell.trashItem(path); } catch (error) { if (await exists(path)) return failure('DELETE_FAILED', error); }
    const removed = await database.run('recordings.remove', { id: Number(id) });
    await loadRecordings();
    return removed;
  });

  // Phone cameras
  handle(CHANNELS.phonesGetState, () => phones.getState());
  handle(CHANNELS.phonesCommand, async (input) => {
    const parsed = phoneCommandSchema.safeParse(input);
    if (!parsed.success) return failure('INVALID_COMMAND', parsed.error.issues[0]?.message ?? 'Invalid command');
    await phones.handle(parsed.data);
    return { ok: true, data: phones.getState() };
  });
  phones.on('state', (state) => toOperator(CHANNELS.phonesState, state));
  phones.on('library', () => void loadLibrary());
  ipcMain.on(CHANNELS.receiverReady, (event: IpcMainEvent) => { if (phones.receiver?.webContents === event.sender) phones.receiverReady(); });
  const configured = new Set<number>();
  ipcMain.on(CHANNELS.receiverStatus, (event: IpcMainEvent, statuses: PhoneStatus[]) => {
    if (phones.receiver?.webContents !== event.sender) return;
    phones.setStatuses(statuses);
    // Each time a phone connects it is given the size and rate chosen for its camera.
    for (const s of statuses) {
      if (s.status !== 'connected') configured.delete(s.id);
      else if (!configured.has(s.id)) {
        configured.add(s.id);
        const camera = production.library.cameras.find((c) => phoneIdOf(c.deviceId) === s.id);
        if (camera) configurePhone(camera);
      }
    }
  });

  // Folders
  const chooseFolder = async (title: string): Promise<string | null> => {
    const chosen = await dialog.showOpenDialog(services.operator()!, { title, properties: ['openDirectory', 'createDirectory'] });
    return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
  };
  const moveDatabases = async (folder: string | null): Promise<Result<string | null>> => {
    const from = locations.database;
    const target = folder ?? join(paths.data, 'database');
    const previous = locations.isCustom('database') ? from : null;
    let useExisting = false;
    if (holdsDatabases(target)) {
      const answer = await dialog.showMessageBox(services.operator()!, { type: 'question', message: 'That folder already holds Production Studio databases.', detail: 'Use them instead of the current ones? The current databases stay where they are.', buttons: ['Use them', 'Cancel'], cancelId: 1, defaultId: 1 });
      if (answer.response !== 0) return cancelled;
      useExisting = true;
    }
    let problem: unknown = null;
    await database.whileClosed(async () => {
      try { if (!useExisting) await copyDatabases(from, target); locations.set('database', folder); } catch (error) { problem = error; }
    });
    if (problem) return failure('MOVE_FAILED', problem);
    const phase = await database.settled();
    if (phase.phase === 'error') {
      await database.whileClosed(async () => { locations.set('database', previous); });
      return failure('MOVE_FAILED', `The databases in the new folder could not be opened, so the old ones are still in use. ${phase.message}`);
    }
    return { ok: true, data: target };
  };
  handle(CHANNELS.locationChange, async (which) => {
    if (which !== 'database' && which !== 'recordings') return failure('INVALID_INPUT', 'Unknown folder');
    const folder = await chooseFolder(which === 'database' ? 'Choose a folder for the databases' : 'Choose a folder for recordings');
    if (!folder) return cancelled;
    if (folder.startsWith('\\\\') && which === 'database') return failure('INVALID_LOCATION', 'Databases cannot be kept on a network share. Choose a folder on this computer.');
    if (`${folder}${sep}`.toLowerCase().startsWith(`${app.getAppPath()}${sep}`.toLowerCase())) return failure('INVALID_LOCATION', 'Choose a folder outside the program itself.');
    if (which === 'database') return moveDatabases(folder);
    locations.set('recordings', folder);
    return { ok: true, data: folder };
  });
  handle(CHANNELS.locationReset, async (which) => {
    // When the chosen folder cannot be reached there is nothing to copy; the databases in the usual place are opened.
    if (which === 'database' && database.phase.phase === 'error') { locations.set('database', null); database.retry(); return { ok: true, data: locations.database }; }
    if (which === 'database') return locations.isCustom('database') ? moveDatabases(null) : { ok: true, data: locations.database };
    locations.set('recordings', null);
    return { ok: true, data: locations.recordings };
  });
}

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
