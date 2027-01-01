import { MARK_END, MARK_START, parseReferences, unquote } from '@studio/scripture-engine';
import type { SearchHit, SearchResponse } from '@studio/shared';
import { ArrowLeft } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import { Button, Empty, IconButton, Spinner } from '../../components/controls';
import { addToPresentation, closeResults, loadMoreResults, openReference, projectReference, runSearch, useBible } from '../../stores/bible';
import { useUi } from '../../stores/ui';

const reference = (h: SearchHit) => ({ bookNumber: h.bookNumber, chapterStart: h.chapter, verseStart: h.verse, chapterEnd: h.chapter, verseEnd: h.verse });
const Marked = ({ text }: { text: string }) => text.split(MARK_START).map((part, i) => {
  if (i === 0) return part;
  const [hit, rest] = part.split(MARK_END);
  return <span key={i}><mark className="rounded-sm bg-accent-wash px-px font-semibold text-accent">{hit}</mark>{rest}</span>;
});

const Hit = memo(function Hit({ hit, active, index }: { hit: SearchHit; active: boolean; index: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <div ref={ref} role="option" aria-selected={active} data-index={index} className={`flex gap-4 border-b border-line px-4 py-2 ${active ? 'bg-raised' : 'hover:bg-panel'}`}>
      <span className={`w-36 shrink-0 pt-0.5 font-medium ${active ? 'text-accent' : ''}`}>{hit.bookName} {hit.chapter}:{hit.verse}</span>
      <span className="max-w-[72ch] flex-1 font-reader text-[15px] leading-normal"><Marked text={hit.marked} /></span>
    </div>
  );
});

function describe(r: SearchResponse): string {
  const n = `${r.total.toLocaleString()} ${r.total === 1 ? 'verse' : 'verses'}`;
  switch (r.interpretation) {
    case 'reference': return `${n} in ${r.references.length} passages`;
    case 'phrase': return `${n} with this exact phrase`;
    case 'keyword': return `${n} with all of these words`;
    case 'prefix': return `No exact match. ${n} with words that begin this way`;
    case 'any': return `${n} with any of these words`;
    case 'none': return n;
  }
}

export function Results() {
  const { results, resultIndex, searching, searchError, query, mode, bookFilter, translation } = useBible();

  const modern = results?.modernWording ?? null;
  const openText = (text: string): void => { const p = parseReferences(text); if (p.ok) void openReference(p.references[0]!); };
  const at = (target: EventTarget): number => Number((target as HTMLElement).closest<HTMLElement>('[data-index]')?.dataset.index ?? -1);
  const current = results?.hits[resultIndex];

  let content;
  if (searchError) content = <Empty title="The search could not be completed" action={<Button onClick={() => void runSearch()}>Try again</Button>}>{searchError}</Empty>;
  else if (!results) content = <Spinner label="Searching" />;
  else if (results.problem) {
    content = <Empty title={results.problem.message} action={results.problem.candidates.map((c) => <Button key={c} onClick={() => void runSearch({ query: c, mode: 'auto' })}>{c}</Button>)} />;
  } else if (results.hits.length === 0) {
    content = (
      <Empty title={`No verses match “${unquote(query).text}”`} action={<>
        {modern && <Button tone="accent" onClick={() => openText(modern)}>Open {modern}</Button>}
        {mode !== 'any' && <Button onClick={() => void runSearch({ mode: 'any' })}>Match any word</Button>}
        {bookFilter !== null && <Button onClick={() => void runSearch({ bookFilter: null })}>Search all books</Button>}
      </>}>
        {modern ? `Other translations use this wording. In the ${translation} the verse reads differently.` : 'Check the spelling, or try fewer words. The KJV often uses older wording.'}
      </Empty>
    );
  } else {
    content = (
      <div id="search-results" role="listbox" aria-label="Search results" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto focus-visible:outline-none"
        onClick={(e) => { const i = at(e.target); if (i >= 0) useBible.setState({ resultIndex: i }); }}
        onDoubleClick={(e) => { const h = results.hits[at(e.target)]; if (h) void openReference(reference(h)); }}
        onContextMenu={(e) => {
          const i = at(e.target); const h = results.hits[i];
          if (!h) return;
          useBible.setState({ resultIndex: i });
          useUi.getState().openMenu(e, [
            { label: 'Open in chapter', shortcut: 'Enter', run: () => void openReference(reference(h)) },
            { label: 'Project', shortcut: 'Ctrl+Enter', run: () => void projectReference(reference(h), translation) },
            { label: 'Add to presentation', run: () => void addToPresentation([{ reference: reference(h) }]) },
          ]);
        }}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (step) {
            e.preventDefault();
            useBible.setState({ resultIndex: Math.max(0, Math.min(results.hits.length - 1, resultIndex + step)) });
            if (resultIndex + step >= results.hits.length - 3) void loadMoreResults();
          } else if (e.key === 'Enter' && current) {
            e.preventDefault(); e.stopPropagation();
            void (e.ctrlKey ? projectReference(reference(current), translation) : openReference(reference(current)));
          } else if (e.key === 'Escape') closeResults();
        }}>
        {results.hits.map((h, i) => <Hit key={`${h.bookNumber}.${h.chapter}.${h.verse}.${i}`} hit={h} index={i} active={i === resultIndex} />)}
        {results.hits.length < results.total && <div className="flex justify-center p-3"><Button disabled={searching} onClick={() => void loadMoreResults()}>Show more ({(results.total - results.hits.length).toLocaleString()} left)</Button></div>}
      </div>
    );
  }
  return (
    <section aria-label="Search" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-2">
        <IconButton label="Back to chapter (Esc)" onClick={closeResults}><ArrowLeft size={16} /></IconButton>
        <p data-testid="result-summary" className="min-w-0 flex-1 truncate font-medium">{results && !results.problem ? (results.total > 0 ? describe(results) : 'No results') : 'Search'}</p>
        {current && <><Button onClick={() => void addToPresentation([{ reference: reference(current) }])}>Add</Button><Button tone="live" onClick={() => void projectReference(reference(current), translation)}>Project</Button></>}
      </div>
      {content}
    </section>
  );
}
