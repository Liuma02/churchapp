import type { Presentation, PresentationSummary, ReferenceInput } from '@studio/shared';
import { create } from 'zustand';
import { call } from '../hooks/api';
import { updateSettings, useApp } from './app';
import { sendOutput, syncOutput } from './output';
import { attempt, confirmDialog, notify, promptDialog } from './ui';

interface PresentationState { list: PresentationSummary[] | null; active: Presentation | null; selectedSlide: number | null; busy: boolean }
export const usePresentations = create<PresentationState>()(() => ({ list: null, active: null, selectedSlide: null, busy: false }));

const refreshList = async (): Promise<void> => usePresentations.setState({ list: await call('presentations.list') });

/** Everything is stored as it happens; this puts the stored result on screen and on the output. */
async function accept(next: Presentation): Promise<void> {
  const { selectedSlide } = usePresentations.getState();
  usePresentations.setState({ active: next, selectedSlide: next.slides.some((s) => s.id === selectedSlide) ? selectedSlide : (next.slides[0]?.id ?? null) });
  syncOutput(next);
  await refreshList();
}

const change = (action: () => Promise<Presentation>): Promise<Presentation | undefined> => attempt(async () => {
  usePresentations.setState({ busy: true });
  try { const next = await action(); await accept(next); return next; } finally { usePresentations.setState({ busy: false }); }
});

export async function loadPresentations(): Promise<void> {
  await attempt(async () => {
    await refreshList();
    const wanted = useApp.getState().settings.activePresentationId;
    const known = usePresentations.getState().list?.some((p) => p.id === wanted);
    if (wanted && known) await accept(await call('presentations.get', { id: wanted }));
    else usePresentations.setState({ active: null, selectedSlide: null });
  });
}

export async function openPresentation(id: number): Promise<void> {
  await change(() => call('presentations.get', { id }));
  await updateSettings({ activePresentationId: id });
}

export async function createPresentation(suggested?: string): Promise<Presentation | undefined> {
  const name = suggested ?? await promptDialog('New presentation', 'Name', `Service ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`, 'Create');
  if (!name) return undefined;
  const created = await change(() => call('presentations.create', { name }));
  if (created) await updateSettings({ activePresentationId: created.id });
  return created;
}

export async function renamePresentation(p: PresentationSummary): Promise<void> {
  const name = await promptDialog('Rename presentation', 'Name', p.name, 'Rename');
  if (!name || name === p.name) return;
  await attempt(async () => {
    await call('presentations.rename', { id: p.id, name });
    if (usePresentations.getState().active?.id === p.id) await accept(await call('presentations.get', { id: p.id }));
    else await refreshList();
  });
}

export async function duplicatePresentation(id: number): Promise<void> {
  const copy = await change(() => call('presentations.duplicate', { id }));
  if (copy) await updateSettings({ activePresentationId: copy.id });
}

export async function deletePresentation(p: PresentationSummary): Promise<void> {
  if (!(await confirmDialog(`Delete “${p.name}”?`, `Its ${p.slideCount} ${p.slideCount === 1 ? 'slide' : 'slides'} will be deleted too. This cannot be undone.`, 'Delete'))) return;
  await attempt(async () => {
    await call('presentations.delete', { id: p.id });
    if (usePresentations.getState().active?.id === p.id) {
      usePresentations.setState({ active: null, selectedSlide: null });
      await sendOutput({ type: 'UPDATE_PRESENTATION', presentationId: p.id, name: p.name, slides: [] });
      await updateSettings({ activePresentationId: null });
    }
    await refreshList();
  });
}

/** Adds passages to the open presentation, creating one first when none is open. */
export async function addScripture(references: ReferenceInput[], translation: string): Promise<boolean> {
  let target = usePresentations.getState().active;
  if (!target) target = (await createPresentation(`Service ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`)) ?? null;
  if (!target) return false;
  const { id, name, slides } = target;
  const next = await change(() => call('slides.addScripture', { presentationId: id, translation, references }));
  if (!next) return false;
  const added = next.slides.length - slides.length;
  usePresentations.setState({ selectedSlide: next.slides[slides.length]?.id ?? null });
  notify(`Added ${added} ${added === 1 ? 'slide' : 'slides'} to ${name}`);
  return true;
}

export const reorderSlides = (id: number, slideIds: number[]): Promise<unknown> => change(() => call('slides.reorder', { presentationId: id, slideIds }));
export const removeSlide = (id: number, slideId: number): Promise<unknown> => {
  const { active } = usePresentations.getState();
  const index = active?.slides.findIndex((s) => s.id === slideId) ?? -1;
  usePresentations.setState({ selectedSlide: active?.slides[index + 1]?.id ?? active?.slides[index - 1]?.id ?? null });
  return change(() => call('slides.remove', { presentationId: id, slideIds: [slideId] }));
};
export const setPresentationTheme = (id: number, themeId: string | null): Promise<unknown> => change(() => call('presentations.setTheme', { id, themeId }));
export const updateSlide = (input: Parameters<typeof call<'slides.update'>>[1]): Promise<unknown> => change(() => call('slides.update', input));
