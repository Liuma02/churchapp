import { EMPTY_LIBRARY, type CameraView, initialProductionState, programFrame, type AudioLevels, type DbInput, type OutputFrame, type PhoneCommand, type PhonesState, type ProductionCommand, type ProductionLibrary, type ProductionState, type Recording } from '@studio/shared';
import { useMemo } from 'react';
import { create } from 'zustand';
import { keep } from '../media/keep';
import { call, unwrap } from '../hooks/api';
import { themeFor, useApp } from './app';
import { attempt, notify } from './ui';

interface Production { library: ProductionLibrary; state: ProductionState; recordings: Recording[]; phones: PhonesState | null }
export const useProduction = create<Production>()(() => ({ library: EMPTY_LIBRARY, state: initialProductionState(), recordings: [], phones: null }));

/** Levels change 15 times a second, so they stay out of React and meters read them directly. */
const levelListeners = new Set<(levels: AudioLevels) => void>();
export const onLevels = (listener: (levels: AudioLevels) => void): (() => void) => { levelListeners.add(listener); return () => levelListeners.delete(listener); };

type LibraryOperation = 'scenes.save' | 'scenes.delete' | 'scenes.reorder' | 'cameras.save' | 'cameras.delete' | 'graphics.save' | 'graphics.delete' | 'media.rename' | 'media.describe' | 'audio.save' | 'audio.delete';
/** Saves a change and returns the new library, or undefined when it failed and a message was shown. */
export const edit = <K extends LibraryOperation>(operation: K, input: DbInput<K>): Promise<ProductionLibrary | undefined> => attempt(async () => {
  const library = await (call as (o: K, i: DbInput<K>) => Promise<ProductionLibrary>)(operation, input);
  useProduction.setState({ library });
  return library;
});
export const produce = (command: ProductionCommand): Promise<unknown> => attempt(async () => useProduction.setState({ state: unwrap(await window.studio.production.send(command)) }));
export const phoneCommand = (command: PhoneCommand): Promise<unknown> => attempt(async () => useProduction.setState({ phones: unwrap(await window.studio.phones.send(command)) }));

/** Shown here at once, so quick clicks add up instead of starting from an old picture. */
export const moveCamera = (cameraId: number, view: CameraView): void => {
  useProduction.setState(({ state }) => ({ state: { ...state, cameraViews: { ...state.cameraViews, [cameraId]: view }, following: state.following?.cameraId === cameraId ? null : state.following } }));
  void produce({ type: 'SET_CAMERA_VIEW', cameraId, view });
};

export const take = (kind: 'cut' | 'fade'): void => void produce({ type: 'TAKE', kind, durationMs: kind === 'cut' ? 0 : useApp.getState().settings.fadeMs });
export const clearProgram = (): void => void produce({ type: 'CLEAR_PROGRAM', durationMs: useApp.getState().settings.fadeMs });
export const isRunning = (state: ProductionState): boolean => ['starting', 'on', 'stopping'].includes(state.recording.status);
export const toggleRecording = (): void => void produce({ type: isRunning(useProduction.getState().state) ? 'STOP_RECORDING' : 'START_RECORDING' });

export async function importMedia(): Promise<void> {
  await attempt(async () => {
    const result = unwrap(await window.studio.production.importMedia());
    if (!result) return;
    if (result.added > 0) notify(`Added ${result.added} ${result.added === 1 ? 'file' : 'files'}`);
    for (const problem of result.problems) notify(problem, 'error');
  });
}

export async function loadProduction(): Promise<void> {
  await attempt(async () => {
    const [library, state, recordings, phones] = await Promise.all([call('production.library'), window.studio.production.state(), call('recordings.list'), window.studio.phones.state()]);
    useProduction.setState({ library, state, recordings, phones });
  });
}
export function listenToProduction(): () => void {
  const { production, phones } = window.studio;
  let before = useProduction.getState().state;
  const stops = [
    production.onState((next) => {
      const state = keep(useProduction.getState().state, next);
      if (state.recording.status === 'error' && before.recording !== state.recording && before.recording.status !== 'error') notify(state.recording.message, 'error');
      if (state.virtualCamera.status === 'error' && before.virtualCamera.status !== 'error') notify(state.virtualCamera.message, 'error');
      before = state;
      useProduction.setState({ state });
    }),
    production.onLibrary((library) => useProduction.setState({ library })),
    production.onLevels((levels) => levelListeners.forEach((l) => l(levels))),
    production.onRecordings(() => void call('recordings.list').then((recordings) => useProduction.setState({ recordings }), () => undefined)),
    phones.onState((state) => useProduction.setState({ phones: state })),
  ];
  return () => stops.forEach((stop) => stop());
}

/** The picture the output is drawing, worked out from the same facts. */
export function useProgram(): OutputFrame | null {
  const library = useProduction((s) => s.library);
  const state = useProduction((s) => s.state);
  const { output, themes, settings } = useApp();
  const { program: programId, take: change, preview, liveGraphics, scriptureStyle, transports, cameraViews } = state;
  const program = useMemo(() => programFrame(library, state), [library, programId, change, preview, liveGraphics, scriptureStyle, transports, cameraViews]);
  const slide = output.live ? (output.deck?.slides[output.index] ?? null) : null;
  const theme = themeFor(themes, slide?.themeId, settings.defaultThemeId);
  return useMemo(() => {
    if (!theme) return null;
    const background = library.media.find((m) => m.id === theme.backgroundMediaId);
    return { slide, theme, scale: settings.scriptureScale, sizes: settings.scriptureSizes, lowerArea: settings.lowerArea, bible: settings.bibleReveal, bibleSince: output.bibleSince, program: background && !program.media.includes(background) ? { ...program, media: [...program.media, background] } : program };
  }, [program, slide, theme, library.media, settings.scriptureScale, settings.scriptureSizes, settings.lowerArea, settings.bibleReveal, output.bibleSince]);
}
