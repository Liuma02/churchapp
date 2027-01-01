import { ChevronLeft, ChevronRight, Copy, ListPlus, Star, TextSelect } from 'lucide-react';
import { memo, useEffect, useMemo, useRef } from 'react';
import { Button, Empty, IconButton, Spinner } from '../../components/controls';
import { shortcutFor } from '../../hooks/useShortcuts';
import { bookName, useApp } from '../../stores/app';
import {
  addToPresentation, clearSelection, copyPassages, openChapter, passagesIn, projectPassages, selectChapter, selectVerse, stepChapter, stepVerse, toggleFavourites, useBible, verseKey,
} from '../../stores/bible';
import { useUi, type MenuItem } from '../../stores/ui';

const Verse = memo(function Verse({ verse, text, selected, live, focused }: { verse: number; text: string; selected: boolean; live: boolean; focused: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [row, list] = [ref.current, ref.current?.parentElement];
    if (!focused || !row || !list) return;
    const [r, l] = [row.getBoundingClientRect(), list.getBoundingClientRect()];
    if (r.top < l.top || r.bottom > l.bottom) row.scrollIntoView({ block: r.bottom < l.top - 200 || r.top > l.bottom + 200 ? 'center' : 'nearest' });
  }, [focused]);
  return (
    <div ref={ref} role="option" aria-selected={selected} data-verse={verse}
      className={`relative flex gap-3 rounded-sm py-[0.28em] pl-4 pr-4 ${selected ? 'bg-accent-wash' : 'hover:bg-panel'}`}>
      {live && <span title="On the output now" className="absolute inset-y-0.5 left-0 w-[3px] rounded-full bg-live" />}
      <span className={`w-7 shrink-0 pt-[0.32em] text-right font-sans text-[0.68em] tabular-nums ${selected ? 'font-semibold text-accent' : 'text-ink-faint'}`}>{verse}</span>
      <span className="max-w-[68ch] flex-1">{text}</span>
    </div>
  );
});

export function Reader() {
  const { data, loadError, selection, focusVerse, bookNumber, chapter, translation, favourites } = useBible();
  const settings = useApp((s) => s.settings);
  const output = useApp((s) => s.output);
  const scroller = useRef<HTMLDivElement>(null);
  const passages = useMemo(() => passagesIn(selection), [selection]);
  const selected = useMemo(() => new Set(selection.map(verseKey)), [selection]);
  const live = output.live ? output.deck?.slides[output.index] : undefined;
  const liveKeys = useMemo(() => {
    // Slide ids from the Bible start with the translation and book; slides from a presentation are matched by name.
    const own = live && live.translation === translation && live.reference.startsWith(`${bookNumber === 19 ? 'Psalm' : bookName(bookNumber)} `);
    return new Set(own ? live.verses.map((v) => v.chapter * 1000 + v.verse) : []);
  }, [live, translation, bookNumber]);
  useEffect(() => { if (useBible.getState().focusVerse === null) scroller.current?.scrollTo(0, 0); }, [data]);

  const last = useApp.getState().books.at(-1);
  const starred = passages.length > 0 && passages.every((p) => favourites.some((f) => f.translation === translation && f.label === p.label));
  const key = (action: Parameters<typeof shortcutFor>[1]): string => shortcutFor(settings, action);
  const menu = (): MenuItem[] => {
    const chosen = passagesIn(useBible.getState().selection);
    return [
      { label: 'Project', shortcut: key('output.project'), run: () => void projectPassages(chosen) },
      { label: 'Add to presentation', shortcut: key('scripture.addToPresentation'), run: () => void addToPresentation(chosen) },
      { label: 'Add or remove favourite', shortcut: key('scripture.favourite'), run: () => void toggleFavourites(chosen) },
      { label: 'Copy', shortcut: key('scripture.copy'), run: () => void copyPassages(chosen) },
      'separator',
      { label: 'Select whole chapter', shortcut: 'Ctrl+A', run: selectChapter },
      { label: 'Clear selection', shortcut: 'Esc', run: clearSelection },
    ];
  };
  const verseAt = (target: EventTarget): number | null => { const v = (target as HTMLElement).closest<HTMLElement>('[data-verse]')?.dataset.verse; return v ? Number(v) : null; };

  return (
    <section aria-label="Scripture" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        <IconButton label="Previous chapter" disabled={bookNumber === 1 && chapter === 1} onClick={() => void stepChapter(-1)}><ChevronLeft size={17} /></IconButton>
        <IconButton label="Next chapter" disabled={bookNumber === last?.bookNumber && chapter === last.chapterCount} onClick={() => void stepChapter(1)}><ChevronRight size={17} /></IconButton>
        <h1 data-testid="chapter-title" className="min-w-0 flex-1 truncate pl-1 text-[15px] font-semibold">{bookNumber === 19 ? 'Psalm' : bookName(bookNumber)} {chapter}</h1>
        <IconButton label="Select whole chapter (Ctrl+A)" onClick={selectChapter}><TextSelect size={15} /></IconButton>
        <IconButton label={`Copy (${key('scripture.copy')})`} disabled={!passages.length} onClick={() => void copyPassages(passages)}><Copy size={15} /></IconButton>
        <IconButton label={`${starred ? 'Remove from favourites' : 'Add to favourites'} (${key('scripture.favourite')})`} aria-pressed={starred} disabled={!passages.length} onClick={() => void toggleFavourites(passages)}><Star size={15} className={starred ? 'fill-accent text-accent' : ''} /></IconButton>
        <Button disabled={!passages.length} title={key('scripture.addToPresentation')} onClick={() => void addToPresentation(passages)}><ListPlus size={14} />Add</Button>
        <Button tone="live" disabled={!passages.length} title={key('output.project')} onClick={() => void projectPassages(passages)}>Project</Button>
      </div>
      {loadError ? <Empty title="This chapter could not be opened" action={<Button onClick={() => void openChapter(bookNumber, chapter)}>Try again</Button>}>{loadError}</Empty> : !data ? <Spinner label="Opening chapter" /> : (
        <div ref={scroller} id="scripture-reader" role="listbox" aria-multiselectable aria-label={`${bookName(data.bookNumber)} ${data.chapter} verses`} tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto py-3 pr-2 font-reader leading-[1.6] focus-visible:outline-none" style={{ fontSize: settings.readerFontSize }}
          onClick={(e) => { const v = verseAt(e.target); if (v) selectVerse(v, e.shiftKey ? 'extend' : e.ctrlKey ? 'toggle' : 'one'); }}
          onDoubleClick={() => void projectPassages(passagesIn(useBible.getState().selection))}
          onContextMenu={(e) => {
            const v = verseAt(e.target);
            if (!v) return;
            if (!selected.has(verseKey({ bookNumber, chapter, verse: v }))) selectVerse(v, 'one');
            useUi.getState().openMenu(e, menu());
          }}
          onKeyDown={(e) => {
            const plain = !e.ctrlKey && !e.altKey;
            if (plain && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); void stepVerse(e.key === 'ArrowDown' ? 1 : -1, e.shiftKey); }
            else if (plain && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); void stepChapter(e.key === 'ArrowRight' ? 1 : -1); }
            else if (e.ctrlKey && e.key === 'a') { e.preventDefault(); selectChapter(); }
            else if (plain && e.key === 'Enter') { e.preventDefault(); void projectPassages(passages); }
            else if (e.key === 'Escape') clearSelection();
          }}>
          {data.title && <p className="mb-1 pl-14 pr-4 italic text-ink-soft">{data.title}</p>}
          {data.verses.map((v) => <Verse key={v.verse} verse={v.verse} text={v.text} selected={selected.has(verseKey({ bookNumber: data.bookNumber, ...v }))} live={liveKeys.has(v.chapter * 1000 + v.verse)} focused={focusVerse === v.verse} />)}
        </div>
      )}
    </section>
  );
}
