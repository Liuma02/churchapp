import type { LiveSlide, OutputCommand, Presentation, Slide } from '@studio/shared';
import { unwrap } from '../hooks/api';
import { useApp } from './app';
import { attempt } from './ui';

export const sendOutput = (command: OutputCommand): Promise<unknown> =>
  attempt(async () => useApp.setState({ output: unwrap(await window.studio.output.send(command)) }));

export const slideId = (slide: Slide): string => `slide-${slide.id}`;
export const toLiveSlide = (slide: Slide, presentationTheme: string | null): LiveSlide => ({
  id: slideId(slide), reference: slide.label, translation: slide.translation, verses: slide.verses, themeId: slide.themeId ?? presentationTheme, display: slide.displayConfig,
});

export async function projectPresentation(presentation: Presentation, index: number): Promise<void> {
  const slide = presentation.slides[index];
  if (!slide) return;
  await sendOutput({
    type: 'PROJECT_SCRIPTURE', index,
    deck: { source: { kind: 'presentation', presentationId: presentation.id, name: presentation.name }, slides: presentation.slides.map((s) => toLiveSlide(s, presentation.themeId)) },
  });
  await attempt(async () => { await window.studio.db('history.addProjection', { translation: slide.translation, reference: slide.reference }); });
}

/** Passes edits on to the output when the edited presentation is the one being shown. */
export function syncOutput(presentation: Presentation): void {
  const { deck } = useApp.getState().output;
  if (deck?.source.kind === 'presentation' && deck.source.presentationId === presentation.id) {
    void sendOutput({ type: 'UPDATE_PRESENTATION', presentationId: presentation.id, name: presentation.name, slides: presentation.slides.map((s) => toLiveSlide(s, presentation.themeId)) });
  }
}
