import { chaptersIn, firstChapter } from '@studio/scripture-engine';
import type { Book } from '@studio/shared';
import { useState } from 'react';
import { PanelHeader, Segmented } from '../../components/controls';
import { ResizablePanel } from '../../components/ResizablePanel';
import { useApp } from '../../stores/app';
import { openChapter, setTranslation, useBible } from '../../stores/bible';

export function BookNavigator() {
  const books = useApp((s) => s.books);
  const translations = useApp((s) => s.translations);
  const bookNumber = useBible((s) => s.bookNumber);
  const chapter = useBible((s) => s.chapter);
  const translation = useBible((s) => s.translation);
  const [chosen, setChosen] = useState<{ testament: Book['testament']; for: number } | null>(null);
  const book = books[bookNumber - 1];
  // Follows the open book until the operator picks a testament, and again after the book changes.
  const testament = chosen?.for === bookNumber ? chosen.testament : (book?.testament ?? 'NT');
  return (
    <ResizablePanel id="books" label="Books" side="left" initial={212} min={180} max={320}>
      <div className="space-y-2 border-b border-line p-2.5">
        <select className="field w-full" aria-label="Translation" value={translation} onChange={(e) => void setTranslation(e.target.value)}>
          {translations.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
        </select>
        <Segmented label="Testament" value={testament} options={[['OT', 'Old'], ['NT', 'New'], ['AP', 'Apocrypha']]} onChange={(t) => setChosen({ testament: t, for: bookNumber })} />
      </div>
      <div role="listbox" aria-label="Bible books" className="min-h-0 flex-1 overflow-y-auto py-1">
        {books.filter((b) => b.testament === testament).map((b) => (
          <button key={b.bookNumber} type="button" role="option" aria-selected={b.bookNumber === bookNumber} onClick={() => void openChapter(b.bookNumber, firstChapter(b.bookNumber))}
            className={`flex h-[26px] w-full items-center px-3 text-left ${b.bookNumber === bookNumber ? 'bg-accent-wash font-medium text-accent' : 'hover:bg-raised'}`}>
            <span title={b.name} className="flex-1 truncate">{b.name}</span><span className="tabular-nums text-ink-faint">{chaptersIn(b.bookNumber)}</span>
          </button>
        ))}
      </div>
      <div className="flex max-h-[38%] shrink-0 flex-col border-t border-line">
        <PanelHeader title={`${book?.name ?? ''} chapters`} />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(32px,1fr))] gap-0.5 overflow-y-auto p-2">
          {Array.from({ length: book ? chaptersIn(bookNumber) : 0 }, (_, i) => i + firstChapter(bookNumber)).map((n) => (
            <button key={n} type="button" aria-label={`Chapter ${n}`} aria-pressed={n === chapter} onClick={() => void openChapter(bookNumber, n)}
              className={`h-6 rounded-sm tabular-nums ${n === chapter ? 'bg-accent font-medium text-accent-ink' : 'text-ink-soft hover:bg-hover hover:text-ink'}`}>{n}</button>
          ))}
        </div>
      </div>
    </ResizablePanel>
  );
}
