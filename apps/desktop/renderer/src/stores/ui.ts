import type { ReactNode } from 'react';
import { create } from 'zustand';
import { messageOf } from '../hooks/api';

export type View = 'home' | 'production' | 'cameras' | 'bible' | 'presentations' | 'graphics' | 'audio' | 'recordings' | 'media' | 'settings';
export type MenuItem = { label: string; shortcut?: string | undefined; danger?: boolean; disabled?: boolean; run: () => void } | 'separator';
export interface Toast { id: number; tone: 'info' | 'error'; text: string }
export interface DialogRequest {
  title: string; body?: ReactNode; confirm: string; danger?: boolean;
  /** Present when the dialog asks for a line of text. */
  input?: { label: string; value: string };
  resolve: (value: string | null) => void;
}

interface UiState {
  view: View; settingsSection: string;
  toasts: Toast[]; menu: { x: number; y: number; items: MenuItem[] } | null; dialog: DialogRequest | null;
  go: (view: View, section?: string) => void;
  openMenu: (event: { clientX: number; clientY: number; preventDefault: () => void }, items: MenuItem[]) => void;
  closeMenu: () => void;
  dismiss: (id: number) => void;
}

export const useUi = create<UiState>()((set) => ({
  view: 'home', settingsSection: 'appearance', toasts: [], menu: null, dialog: null,
  go: (view, section) => set((s) => ({ view, settingsSection: section ?? s.settingsSection, menu: null })),
  openMenu: (event, items) => { event.preventDefault(); set({ menu: { x: event.clientX, y: event.clientY, items } }); },
  closeMenu: () => set({ menu: null }),
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

let nextToast = 1;
export function notify(text: string, tone: Toast['tone'] = 'info'): void {
  const id = nextToast++;
  useUi.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, tone, text }] }));
  setTimeout(() => useUi.getState().dismiss(id), tone === 'error' ? 8000 : 3000);
}

/** Runs an action and shows a message if it fails, so no failure is silent. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | undefined> {
  try { return await action(); } catch (error) { notify(messageOf(error), 'error'); return undefined; }
}

const ask = (request: Omit<DialogRequest, 'resolve'>): Promise<string | null> =>
  new Promise((resolve) => useUi.setState({ dialog: { ...request, resolve: (value) => { useUi.setState({ dialog: null }); resolve(value); } } }));
export const confirmDialog = async (title: string, body: ReactNode, confirm: string): Promise<boolean> => (await ask({ title, body, confirm, danger: true })) !== null;
export const promptDialog = (title: string, label: string, value: string, confirm: string): Promise<string | null> => ask({ title, confirm, input: { label, value } });
