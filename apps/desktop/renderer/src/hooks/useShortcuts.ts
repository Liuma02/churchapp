import { noteSearchFocus } from './searchFocus';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, type Settings, type ShortcutAction } from '@studio/shared';
import { useEffect } from 'react';
import { flushSync } from 'react-dom';
import { useApp } from '../stores/app';
import { addToPresentation, copyPassages, passagesIn, projectPassages, toggleFavourites, useBible } from '../stores/bible';
import { projectPresentation, sendOutput } from '../stores/output';
import { usePresentations } from '../stores/presentations';
import { take, toggleRecording } from '../stores/production';
import { useUi } from '../stores/ui';

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  'search.focus': 'Search scripture', 'nav.home': 'Go to Home', 'nav.bible': 'Go to Bible', 'nav.presentations': 'Go to Presentations', 'nav.settings': 'Go to Settings',
  'nav.production': 'Go to Production', 'nav.cameras': 'Go to Cameras', 'nav.graphics': 'Go to Graphics', 'nav.audio': 'Go to Audio', 'nav.recordings': 'Go to Recordings', 'nav.media': 'Go to Media Library',
  'production.take': 'Fade to the preview scene', 'production.cut': 'Cut to the preview scene', 'recording.toggle': 'Start or stop recording',
  'output.project': 'Project selection', 'output.clear': 'Clear output', 'output.next': 'Next slide', 'output.previous': 'Previous slide',
  'scripture.favourite': 'Add or remove favourite', 'scripture.addToPresentation': 'Add to presentation', 'scripture.copy': 'Copy scripture',
};

/** The name of a key press, such as "Ctrl+Shift+A". Null while only modifiers are held. */
export function comboOf(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Process'].includes(e.key) || e.metaKey) return null;
  const key = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}
export const shortcutFor = (settings: Settings, action: ShortcutAction): string => settings.shortcuts[action] ?? DEFAULT_SHORTCUTS[action];

export function focusSearch(): void {
  noteSearchFocus();
  flushSync(() => useUi.getState().go('bible')); // focused before the next key arrives, so no letter is lost
  const input = document.querySelector<HTMLInputElement>('#scripture-search');
  input?.focus();
  input?.select();
}

const bibleSelection = () => passagesIn(useBible.getState().selection);
const ACTIONS: Record<ShortcutAction, () => void> = {
  'search.focus': focusSearch,
  'nav.home': () => useUi.getState().go('home'),
  'nav.bible': () => useUi.getState().go('bible'),
  'nav.presentations': () => useUi.getState().go('presentations'),
  'nav.settings': () => useUi.getState().go('settings'),
  'nav.production': () => useUi.getState().go('production'),
  'nav.cameras': () => useUi.getState().go('cameras'),
  'nav.graphics': () => useUi.getState().go('graphics'),
  'nav.audio': () => useUi.getState().go('audio'),
  'nav.recordings': () => useUi.getState().go('recordings'),
  'nav.media': () => useUi.getState().go('media'),
  'production.take': () => take('fade'),
  'production.cut': () => take('cut'),
  'recording.toggle': toggleRecording,
  'output.project': () => {
    if (useUi.getState().view === 'presentations') {
      const { active, selectedSlide } = usePresentations.getState();
      if (active) void projectPresentation(active, active.slides.findIndex((s) => s.id === selectedSlide));
    } else void projectPassages(bibleSelection());
  },
  'output.clear': () => void sendOutput({ type: 'CLEAR_OUTPUT' }),
  'output.next': () => void sendOutput({ type: 'NEXT_SLIDE' }),
  'output.previous': () => void sendOutput({ type: 'PREVIOUS_SLIDE' }),
  'scripture.favourite': () => void toggleFavourites(bibleSelection()),
  'scripture.addToPresentation': () => void addToPresentation(bibleSelection()),
  'scripture.copy': () => void copyPassages(bibleSelection()),
};

export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || useUi.getState().dialog || useUi.getState().menu) return;
      const combo = comboOf(e);
      if (!combo) return;
      const { settings, loaded } = useApp.getState();
      if (!loaded) return;
      const action = SHORTCUT_ACTIONS.find((a) => shortcutFor(settings, a) === combo);
      if (!action) return;
      e.preventDefault();
      ACTIONS[action]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
