import type {
  AppInfo, AudioLevels, DatabasePhase, DbInput, DbOperation, DbOutputs, DisplayInfo, OutputCommand, OutputState, PhoneCommand, PhonesState,
  ProductionCommand, ProductionLibrary, ProductionState, Recording, Result, Theme, ThemeEntry,
} from '@studio/shared';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CHANNELS } from '../../../../packages/shared/src/channels';
import { relayPorts } from './ports';

relayPorts();

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;
const subscribe = <T>(channel: string) => (listener: (value: T) => void): (() => void) => {
  const wrapped = (_event: IpcRendererEvent, value: T): void => listener(value);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
};

const api = {
  db: <K extends DbOperation>(operation: K, input: DbInput<K>): Promise<Result<DbOutputs[K]>> => invoke(CHANNELS.db, operation, input),
  database: {
    phase: (): Promise<DatabasePhase> => invoke(CHANNELS.dbPhaseGet),
    retry: (): Promise<void> => invoke(CHANNELS.dbRetry),
    onPhase: subscribe<DatabasePhase>(CHANNELS.dbPhase),
    backup: (): Promise<Result<string | null>> => invoke(CHANNELS.backupCreate),
    restore: (): Promise<Result<string | null>> => invoke(CHANNELS.backupRestore),
    importBible: (): Promise<Result<{ status: string; verses: number; translation: string } | null>> => invoke(CHANNELS.importBible),
  },
  output: {
    send: (command: OutputCommand): Promise<Result<OutputState>> => invoke(CHANNELS.outputCommand, command),
    open: (): Promise<OutputState> => invoke(CHANNELS.outputOpen),
    close: (): Promise<OutputState> => invoke(CHANNELS.outputClose),
    state: (): Promise<OutputState> => invoke(CHANNELS.outputGetState),
    onState: subscribe<OutputState>(CHANNELS.outputState),
  },
  system: {
    info: (): Promise<AppInfo> => invoke(CHANNELS.appInfo),
    displays: (): Promise<DisplayInfo[]> => invoke(CHANNELS.displays),
    onDisplays: subscribe<DisplayInfo[]>(CHANNELS.displaysChanged),
    /** Asks for a folder. Null means the operator cancelled. */
    changeLocation: (which: 'database' | 'recordings'): Promise<Result<string | null>> => invoke(CHANNELS.locationChange, which),
    resetLocation: (which: 'database' | 'recordings'): Promise<Result<string | null>> => invoke(CHANNELS.locationReset, which),
    reveal: (which: 'data' | 'database' | 'recordings'): Promise<void> => invoke(CHANNELS.reveal, which),
    copy: (text: string): Promise<void> => invoke(CHANNELS.copy, text),
  },
  production: {
    send: (command: ProductionCommand): Promise<Result<ProductionState>> => invoke(CHANNELS.productionCommand, command),
    state: (): Promise<ProductionState> => invoke(CHANNELS.productionGetState),
    onState: subscribe<ProductionState>(CHANNELS.productionState),
    onLibrary: subscribe<ProductionLibrary>(CHANNELS.productionLibrary),
    onLevels: subscribe<AudioLevels>(CHANNELS.audioLevels),
    importMedia: (): Promise<Result<{ added: number; problems: string[] } | null>> => invoke(CHANNELS.mediaImport),
    deleteMedia: (id: number): Promise<Result<null>> => invoke(CHANNELS.mediaDelete, id),
    deleteRecording: (id: number): Promise<Result<Recording[]>> => invoke(CHANNELS.recordingDelete, id),
    revealRecording: (id: number): Promise<Result<null>> => invoke(CHANNELS.recordingReveal, id),
    onRecordings: subscribe<null>(CHANNELS.recordingsChanged),
  },
  phones: {
    send: (command: PhoneCommand): Promise<Result<PhonesState>> => invoke(CHANNELS.phonesCommand, command),
    state: (): Promise<PhonesState> => invoke(CHANNELS.phonesGetState),
    onState: subscribe<PhonesState>(CHANNELS.phonesState),
  },
  themes: {
    list: (): Promise<ThemeEntry[]> => invoke(CHANNELS.themesList),
    save: (theme: Theme): Promise<Result<ThemeEntry[]>> => invoke(CHANNELS.themesSave, theme),
    remove: (id: string): Promise<Result<ThemeEntry[]>> => invoke(CHANNELS.themesDelete, id),
  },
};
export type StudioApi = typeof api;
contextBridge.exposeInMainWorld('studio', api);
