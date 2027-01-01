import type { Favourite, ReferenceInput, SlideVerse } from '@studio/shared';
import { ChevronDown, Plus, X } from 'lucide-react';
import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { Button, Hint, IconButton } from '../../components/controls';
import { ResizablePanel } from '../../components/ResizablePanel';
import { call } from '../../hooks/api';
import { useApp } from '../../stores/app';
import { addToPresentation, clearSelection, openReference, passagesIn, projectPassages, projectReference, refreshFavourites, useBible, verseKey } from '../../stores/bible';
import { projectPresentation, slideId } from '../../stores/output';
import { removeSlide, usePresentations } from '../../stores/presentations';
import { attempt, confirmDialog, promptDialog, useUi, type MenuItem } from '../../stores/ui';

function Section({ id, title, count, actions, children }: { id: string; title: string; count?: number; actions?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(localStorage.getItem(`section.${id}`) !== 'closed');
  return (
    <section aria-label={title} className="border-b border-line">
      <div className="sticky top-0 z-[1] flex h-8 items-center bg-panel pr-1.5">
        <button type="button" aria-expanded={open} className="flex h-full flex-1 items-center gap-1.5 pl-2 text-left" onClick={() => { localStorage.setItem(`section.${id}`, open ? 'closed' : 'open'); setOpen(!open); }}>
          <ChevronDown size={13} className={`text-ink-faint ${open ? '' : '-rotate-90'}`} /><span className="heading">{title}</span>{count ? <span className="tabular-nums text-ink-faint">{count}</span> : null}
        </button>
        {actions}
      </div>
      {open && <div className="pb-1.5">{children}</div>}
    </section>
  );
}

function PassageRow({ label, text, live, onOpen, onProject, onMenu, action }: { label: string; text?: string; live?: boolean; onOpen: () => void; onProject: () => void; onMenu?: (e: MouseEvent) => void; action?: ReactNode }) {
  return (
    <div className="group relative flex items-center gap-1 pl-3 pr-1.5 hover:bg-raised" onContextMenu={onMenu}>
      {live && <span className="absolute inset-y-1 left-0.5 w-[3px] rounded-full bg-live" />}
      <button type="button" className="min-w-0 flex-1 py-1 text-left" title="Double-click to project" onClick={onOpen} onDoubleClick={onProject}>
        <span className="block truncate font-medium">{label}</span>{text && <span className="block truncate text-ink-faint">{text}</span>}
      </button>
      {action}
    </div>
  );
}
const plain = (verses: readonly SlideVerse[]): string => verses.map((v) => v.text).join(' ');

export function SidePanel() {
  const { selection, favourites, collections, recentProjections, translation } = useBible();
  const { active } = usePresentations();
  const output = useApp((s) => s.output);
  const go = useUi((s) => s.go);
  const openMenu = useUi((s) => s.openMenu);
  const [filter, setFilter] = useState<number | null>(null);
  const passages = useMemo(() => passagesIn(selection), [selection]);
  const liveId = output.live ? output.deck?.slides[output.index]?.id : undefined;
  const collection = collections.find((c) => c.id === filter) ?? null;
  const shown = collection ? favourites.filter((f) => f.collectionId === collection.id) : favourites;

  const actions = (reference: ReferenceInput, code: string): MenuItem[] => [
    { label: 'Open in chapter', run: () => void openReference(reference) },
    { label: 'Project', run: () => void projectReference(reference, code) },
    { label: 'Add to presentation', run: () => void addToPresentation([{ reference }], code) },
  ];
  const assign = (f: Favourite, collectionId: number | null): void => void attempt(async () => { await call('favourites.setCollection', { id: f.id, collectionId }); await refreshFavourites(); });
  const newCollection = async (f?: Favourite): Promise<void> => {
    const name = await promptDialog('New collection', 'Name', '', 'Create');
    if (name) await attempt(async () => {
      const made = await call('collections.create', { name });
      if (f) await call('favourites.setCollection', { id: f.id, collectionId: made.id });
      await refreshFavourites();
    });
  };
  const favouriteMenu = (f: Favourite): MenuItem[] => [
    ...actions(f.reference, f.translation), 'separator',
    ...collections.filter((c) => c.id !== f.collectionId).map((c) => ({ label: `Move to ${c.name}`, run: () => assign(f, c.id) })),
    ...(f.collectionId ? [{ label: 'Remove from collection', run: () => assign(f, null) }] : []),
    { label: 'Move to new collection', run: () => void newCollection(f) }, 'separator',
    { label: 'Remove favourite', danger: true, run: () => void attempt(async () => { await call('favourites.remove', { id: f.id }); await refreshFavourites(); }) },
  ];
  const collectionMenu = (e: MouseEvent): void => openMenu(e, [
    { label: 'New collection', run: () => void newCollection() },
    ...(collection ? [
      { label: `Rename ${collection.name}`, run: () => void promptDialog('Rename collection', 'Name', collection.name, 'Rename').then((name) => { if (name) void attempt(async () => { await call('collections.rename', { id: collection.id, name }); await refreshFavourites(); }); }) },
      { label: `Delete ${collection.name}`, danger: true, run: () => void confirmDialog(`Delete “${collection.name}”?`, 'The favourites in it are kept.', 'Delete').then((yes) => { if (yes) void attempt(async () => { await call('collections.delete', { id: collection.id }); setFilter(null); await refreshFavourites(); }); }) },
    ] : []),
  ]);

  return (
    <ResizablePanel id="scripture-tools" label="Scripture tools" side="right" initial={270} min={220} max={420}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section id="selected" title="Selected scriptures" count={passages.length} actions={passages.length > 0 && <IconButton label="Clear selection" className="!h-6 !w-6" onClick={clearSelection}><X size={13} /></IconButton>}>
          {passages.length === 0 ? <Hint>Click a verse to select it. Hold Ctrl to add verses, or Shift for a passage.</Hint> : passages.map((p) => (
            <PassageRow key={p.label} label={p.label} text={plain(p.verses)} onOpen={() => void openReferenceKeepingSelection(p.reference)} onProject={() => void projectPassages([p])}
              action={<IconButton label={`Remove ${p.label}`} className="!h-6 !w-6 opacity-0 focus:opacity-100 group-hover:opacity-100" onClick={() => { const gone = new Set(p.verses.map(verseKey)); useBible.setState({ selection: selection.filter((v) => !gone.has(verseKey(v))) }); }}><X size={13} /></IconButton>} />
          ))}
        </Section>
        <Section id="queue" title="Presentation queue" count={active?.slides.length ?? 0} actions={<Button tone="quiet" className="!h-6 !px-1.5" onClick={() => go('presentations')}>Edit</Button>}>
          {active && <p className="truncate px-3 pb-1 text-ink-faint">{active.name}</p>}
          {!active?.slides.length ? <Hint>Add scripture to build a queue. Double-click an item to project it.</Hint> : active.slides.map((s, i) => (
            <PassageRow key={s.id} label={s.label} live={liveId === slideId(s)} onOpen={() => usePresentations.setState({ selectedSlide: s.id })} onProject={() => void projectPresentation(active, i)}
              onMenu={(e) => openMenu(e, [{ label: 'Project', run: () => void projectPresentation(active, i) }, { label: 'Open in chapter', run: () => void openReference(s.reference) }, 'separator', { label: 'Remove slide', danger: true, run: () => void removeSlide(active.id, s.id) }])}
              action={<Button tone="quiet" className="!h-6 !px-1.5 opacity-0 focus:opacity-100 group-hover:opacity-100" aria-label={`Project ${s.label}`} onClick={() => void projectPresentation(active, i)}>Project</Button>} />
          ))}
        </Section>
        <Section id="favourites" title="Favourites" count={shown.length} actions={<IconButton label="Collections" className="!h-6 !w-6" onClick={collectionMenu}><Plus size={14} /></IconButton>}>
          {collections.length > 0 && <div className="px-3 pb-1"><select aria-label="Collection" className="field w-full" value={collection?.id ?? ''} onChange={(e) => setFilter(e.target.value ? Number(e.target.value) : null)}><option value="">All favourites</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.count})</option>)}</select></div>}
          {shown.length === 0 ? <Hint>{collection ? 'This collection is empty. Right-click a favourite to move it here.' : 'Favourite the verses you use often.'}</Hint> : shown.map((f) => (
            <PassageRow key={f.id} label={f.label} text={f.text} onOpen={() => void openReference(f.reference)} onProject={() => void projectReference(f.reference, f.translation)} onMenu={(e) => openMenu(e, favouriteMenu(f))} />
          ))}
        </Section>
        <Section id="projected" title="Recently projected" actions={recentProjections.length > 0 && <Button tone="quiet" className="!h-6 !px-1.5" onClick={() => void attempt(async () => { await call('history.clear', { kind: 'projection' }); useBible.setState({ recentProjections: [] }); })}>Clear</Button>}>
          {recentProjections.length === 0 ? <Hint>Scripture you project is listed here.</Hint> : recentProjections.map((h) => h.reference && (
            <PassageRow key={h.id} label={h.query} onOpen={() => void openReference(h.reference!)} onProject={() => void projectReference(h.reference!, h.translation ?? translation)} onMenu={(e) => openMenu(e, actions(h.reference!, h.translation))} />
          ))}
        </Section>
      </div>
    </ResizablePanel>
  );
}

async function openReferenceKeepingSelection(reference: ReferenceInput): Promise<void> {
  const { selection } = useBible.getState();
  await openReference(reference);
  useBible.setState({ selection });
}
