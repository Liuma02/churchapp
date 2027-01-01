import { parseReferences } from '@studio/scripture-engine';
import type { Presentation, PresentationSummary, Slide } from '@studio/shared';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, Empty, Hint, IconButton, PanelHeader, Spinner } from '../../components/controls';
import { ResizablePanel } from '../../components/ResizablePanel';
import { StageThumbnail } from '../../components/ScriptureStage';
import { shortcutFor } from '../../hooks/useShortcuts';
import { themeFor, useApp } from '../../stores/app';
import { openReference, useBible } from '../../stores/bible';
import { projectPresentation, slideId, toLiveSlide } from '../../stores/output';
import {
  addScripture, createPresentation, deletePresentation, duplicatePresentation, openPresentation, removeSlide, renamePresentation, reorderSlides, setPresentationTheme, updateSlide, usePresentations,
} from '../../stores/presentations';
import { useUi } from '../../stores/ui';
import { ago } from '../dashboard/HomeView';

function PresentationList() {
  const { list, active } = usePresentations();
  const openMenu = useUi((s) => s.openMenu);
  const menu = (p: PresentationSummary) => [
    { label: 'Open', run: () => void openPresentation(p.id) },
    { label: 'Rename', run: () => void renamePresentation(p) },
    { label: 'Duplicate', run: () => void duplicatePresentation(p.id) },
    'separator' as const,
    { label: 'Delete', danger: true, run: () => void deletePresentation(p) },
  ];
  return (
    <ResizablePanel id="presentations" label="Presentation list" side="left" initial={232} min={180} max={360}>
      <PanelHeader title="Presentations"><IconButton label="New presentation" onClick={() => void createPresentation()}><Plus size={15} /></IconButton></PanelHeader>
      <div role="listbox" aria-label="Presentations" className="min-h-0 flex-1 overflow-y-auto">
        {list === null ? <Spinner label="Loading" /> : list.length === 0 ? <Hint>No presentations yet.</Hint> : list.map((p) => (
          <button key={p.id} type="button" role="option" aria-selected={p.id === active?.id} onClick={() => void openPresentation(p.id)} onContextMenu={(e) => openMenu(e, menu(p))}
            className={`block w-full border-b border-line px-3 py-1.5 text-left ${p.id === active?.id ? 'bg-accent-wash' : 'hover:bg-raised'}`}>
            <span className={`block truncate font-medium ${p.id === active?.id ? 'text-accent' : ''}`}>{p.name}</span>
            <span className="text-ink-faint">{p.slideCount === 1 ? '1 slide' : `${p.slideCount} slides`}, {ago(p.updatedAt)}</span>
          </button>
        ))}
      </div>
    </ResizablePanel>
  );
}

function AddScripture() {
  const translation = useBible((s) => s.translation);
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<{ message: string; candidates: string[] } | null>(null);
  const add = async (text: string): Promise<void> => {
    const parsed = parseReferences(text);
    if (!parsed.ok) { setProblem(parsed.error); return; }
    setProblem(null);
    if (await addScripture(parsed.references, translation)) setValue('');
  };
  return (
    <div className="border-b border-line px-3 py-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(value); }}>
        <input className="field min-w-0 flex-1" aria-label="Scripture reference to add" placeholder="Add scripture: Psalm 23; Romans 8:28" value={value} maxLength={300} aria-invalid={problem !== null} onChange={(e) => { setValue(e.target.value); setProblem(null); }} />
        <Button type="submit" disabled={!value.trim()}><Plus size={14} />Add slide</Button>
      </form>
      {problem && <div role="alert" className="mt-1.5 flex flex-wrap items-center gap-1.5 text-live">{problem.message}{problem.candidates.map((c) => <Button key={c} className="!h-6 text-ink" onClick={() => void add(c)}>{c}</Button>)}</div>}
    </div>
  );
}

function SlideGrid({ presentation }: { presentation: Presentation }) {
  const themes = useApp((s) => s.themes);
  const defaultTheme = useApp((s) => s.settings.defaultThemeId);
  const output = useApp((s) => s.output);
  const selected = usePresentations((s) => s.selectedSlide);
  const openMenu = useUi((s) => s.openMenu);
  const [dragged, setDragged] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const { slides } = presentation;
  const liveId = output.live ? output.deck?.slides[output.index]?.id : undefined;
  const move = (from: number, to: number): void => {
    if (from === to || to < 0 || to >= slides.length) return;
    const ids = slides.map((s) => s.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    void reorderSlides(presentation.id, ids);
  };
  const select = (index: number): void => {
    const slide = slides[Math.max(0, Math.min(slides.length - 1, index))];
    if (!slide) return;
    usePresentations.setState({ selectedSlide: slide.id });
    document.getElementById(`slide-${slide.id}`)?.focus();
  };
  return (
    <div role="listbox" aria-label="Slides" className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(170px,1fr))] content-start gap-3 overflow-y-auto p-3">
      {slides.map((slide, i) => {
        const theme = themeFor(themes, slide.themeId, presentation.themeId, defaultTheme);
        const live = liveId === slideId(slide);
        return (
          <div key={slide.id} id={`slide-${slide.id}`} role="option" aria-selected={slide.id === selected} aria-label={`Slide ${i + 1}, ${slide.label}`} tabIndex={slide.id === selected || (selected === null && i === 0) ? 0 : -1}
            draggable onDragStart={(e) => { setDragged(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDragged(null); setTarget(null); }}
            onDragOver={(e) => { if (dragged !== null) { e.preventDefault(); setTarget(i); } }} onDrop={(e) => { e.preventDefault(); if (dragged !== null) move(dragged, i); }}
            onClick={() => select(i)} onDoubleClick={() => void projectPresentation(presentation, i)}
            onContextMenu={(e) => {
              select(i);
              openMenu(e, [
                { label: 'Project', shortcut: 'Enter', run: () => void projectPresentation(presentation, i) },
                { label: 'Open in Bible', run: () => void openReference(slide.reference) }, 'separator',
                { label: 'Move earlier', shortcut: 'Alt+Left', disabled: i === 0, run: () => move(i, i - 1) },
                { label: 'Move later', shortcut: 'Alt+Right', disabled: i === slides.length - 1, run: () => move(i, i + 1) }, 'separator',
                { label: 'Remove slide', shortcut: 'Delete', danger: true, run: () => void removeSlide(presentation.id, slide.id) },
              ]);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); void projectPresentation(presentation, i); }
              else if (e.key === 'Delete') void removeSlide(presentation.id, slide.id);
              else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const to = i + (e.key === 'ArrowRight' ? 1 : -1); if (e.altKey) move(i, to); else select(to); }
            }}
            className={`rounded border p-1 ${target === i && dragged !== i ? 'border-accent bg-accent-wash' : slide.id === selected ? 'border-accent bg-raised' : 'border-line hover:border-line-strong'} ${dragged === i ? 'opacity-40' : ''}`}>
            {theme && <StageThumbnail slide={toLiveSlide(slide, presentation.themeId)} theme={theme} />}
            <div className="flex items-center gap-2 px-1 pt-1"><span className="tabular-nums text-ink-faint">{i + 1}</span><span className="min-w-0 flex-1 truncate">{slide.label}</span>{live && <span className="font-semibold text-live">Live</span>}</div>
          </div>
        );
      })}
    </div>
  );
}

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => <label className="flex h-7 items-center gap-2"><input type="checkbox" className="accent-(--accent)" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;

function Inspector({ presentation, slide, index }: { presentation: Presentation; slide: Slide | undefined; index: number }) {
  const themes = useApp((s) => s.themes);
  const defaultTheme = useApp((s) => s.settings.defaultThemeId);
  const theme = themeFor(themes, slide?.themeId, presentation.themeId, defaultTheme);
  const options = themes.map((t) => <option key={t.theme.id} value={t.theme.id}>{t.theme.name}</option>);
  const change = (patch: Partial<Slide['displayConfig']>): void => { if (slide) void updateSlide({ id: slide.id, displayConfig: { ...slide.displayConfig, ...patch } }); };
  return (
    <ResizablePanel id="inspector" label="Slide settings" side="right" initial={270} min={230} max={440}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PanelHeader title="Presentation" />
        <label className="block border-b border-line p-3"><span className="mb-1 block text-ink-soft">Theme</span>
          <select className="field w-full" aria-label="Presentation theme" value={presentation.themeId ?? ''} onChange={(e) => void setPresentationTheme(presentation.id, e.target.value || null)}><option value="">Default theme</option>{options}</select></label>
        <PanelHeader title={slide ? `Slide ${index + 1}` : 'Slide'} />
        {!slide || !theme ? <Hint>Select a slide to change how it looks.</Hint> : (
          <div className="space-y-3 p-3">
            <div className="overflow-hidden rounded border border-line-strong"><StageThumbnail slide={toLiveSlide(slide, presentation.themeId)} theme={theme} /></div>
            <p>{slide.label} <span className="text-ink-faint">{slide.translation}</span></p>
            <label className="block"><span className="mb-1 block text-ink-soft">Theme</span>
              <select className="field w-full" aria-label="Slide theme" value={slide.themeId ?? ''} onChange={(e) => void updateSlide({ id: slide.id, themeId: e.target.value || null })}><option value="">Same as presentation</option>{options}</select></label>
            <label className="block"><span className="mb-1 flex justify-between text-ink-soft"><span>Text size</span><span className="tabular-nums">{Math.round(slide.displayConfig.fontScale * 100)}%</span></span>
              <input type="range" aria-label="Text size" className="w-full accent-(--accent)" min={0.5} max={1.5} step={0.05} value={slide.displayConfig.fontScale} onChange={(e) => change({ fontScale: Number(e.target.value) })} /></label>
            <div><Check label="Show reference" checked={slide.displayConfig.showReference} onChange={(v) => change({ showReference: v })} /><Check label="Show verse numbers" checked={slide.displayConfig.showVerseNumbers} onChange={(v) => change({ showVerseNumbers: v })} /></div>
            <Button tone="live" className="w-full" onClick={() => void projectPresentation(presentation, index)}>Project slide</Button>
          </div>
        )}
      </div>
    </ResizablePanel>
  );
}

export function PresentationsView() {
  const { active, selectedSlide, list, busy } = usePresentations();
  const settings = useApp((s) => s.settings);
  const go = useUi((s) => s.go);
  const index = active?.slides.findIndex((s) => s.id === selectedSlide) ?? -1;
  return (
    <div className="flex h-full">
      <PresentationList />
      {!active ? (
        <div className="min-w-0 flex-1"><Empty title={list?.length ? 'Open a presentation' : 'Create your first presentation'} action={<Button tone="accent" onClick={() => void createPresentation()}>New presentation</Button>}>A presentation holds the scripture slides for a service, in order. Changes are saved as you make them.</Empty></div>
      ) : (
        <>
          <section aria-label="Slides" className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-3">
              <h1 data-testid="presentation-title" className="min-w-0 truncate text-[15px] font-semibold">{active.name}</h1>
              <span className="flex-1 pl-2 text-ink-faint" role="status">{busy ? 'Saving' : 'Saved'}</span>
              <IconButton label="Rename presentation" onClick={() => void renamePresentation(active)}><Pencil size={14} /></IconButton>
              <IconButton label="Duplicate presentation" onClick={() => void duplicatePresentation(active.id)}><Copy size={14} /></IconButton>
              <IconButton label="Delete presentation" onClick={() => void deletePresentation(active)}><Trash2 size={14} /></IconButton>
            </div>
            <AddScripture />
            {active.slides.length === 0
              ? <Empty title="No slides yet" action={<Button onClick={() => go('bible')}>Open the Bible</Button>}>Type a reference above, or select verses in the Bible and press {shortcutFor(settings, 'scripture.addToPresentation')}.</Empty>
              : <SlideGrid presentation={active} />}
          </section>
          <Inspector presentation={active} slide={active.slides[index]} index={index} />
        </>
      )}
    </div>
  );
}
