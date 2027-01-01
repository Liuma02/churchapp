import { settingsSchema, type AppInfo, type Book, type DatabasePhase, type DisplayInfo, type OutputState, type Settings, type SettingsPatch, type Theme, type ThemeEntry, type Translation } from '@studio/shared';
import { create } from 'zustand';
import { call } from '../hooks/api';
import { attempt } from './ui';

interface AppState {
  phase: DatabasePhase; loaded: boolean;
  settings: Settings; books: Book[]; translations: Translation[]; themes: ThemeEntry[]; displays: DisplayInfo[]; info: AppInfo | null;
  output: OutputState;
}

export const useApp = create<AppState>()(() => ({
  phase: { phase: 'starting' }, loaded: false,
  settings: settingsSchema.parse({}), books: [], translations: [], themes: [], displays: [], info: null,
  output: { window: 'closed', live: false, bibleSince: null, deck: null, index: 0, displayLabel: null, mode: 'fullscreen' },
}));

/** Loads what every module needs. Book names are kept here for the life of the window. */
export async function loadApp(): Promise<void> {
  await attempt(async () => {
    const [settings, books, translations, themes, displays, info, output] = await Promise.all([
      call('settings.get'), call('bible.books'), call('bible.translations'), window.studio.themes.list(), window.studio.system.displays(), window.studio.system.info(), window.studio.output.state(),
    ]);
    useApp.setState({ settings, books, translations, themes, displays, info, output, loaded: true });
  });
}

let latest = 0;
export async function updateSettings(patch: SettingsPatch): Promise<void> {
  // Shown at once and then confirmed, so sliders and switches answer immediately. Only the last answer counts.
  const mine = ++latest;
  const before = useApp.getState().settings;
  useApp.setState({ settings: { ...before, ...(patch as Partial<Settings>) } });
  const saved = await attempt(() => call('settings.update', patch));
  if (saved && mine === latest) useApp.setState({ settings: saved });
  else if (!saved) useApp.setState({ settings: before });
}

export const bookName = (bookNumber: number): string => useApp.getState().books[bookNumber - 1]?.name ?? '';

export function themeFor(themes: readonly ThemeEntry[], ...ids: Array<string | null | undefined>): Theme | null {
  for (const id of ids) { const entry = themes.find((t) => t.theme.id === id); if (entry) return entry.theme; }
  return themes[0]?.theme ?? null;
}
