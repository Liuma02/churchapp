import type { SearchMode, Suggestion } from '@studio/shared';
import { Book, BookOpen, History, Search, TextQuote, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from '../../components/controls';
import { call } from '../../hooks/api';
import { searchFocusCount } from '../../hooks/searchFocus';
import { useApp } from '../../stores/app';
import { closeResults, runSearch, setTranslation, useBible } from '../../stores/bible';

const MODES: ReadonlyArray<readonly [SearchMode, string]> = [['auto', 'Automatic'], ['reference', 'Reference'], ['phrase', 'Exact phrase'], ['keyword', 'All words'], ['any', 'Any word']];
const ICONS = { reference: BookOpen, book: Book, history: History, verse: TextQuote } as const;
const DEBOUNCE_MS = 140;

export function SearchBar() {
  const { query, mode, bookFilter, translation, results } = useBible();
  const { books, translations } = useApp();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !query.trim()) { setSuggestions([]); return; }
    let current = true;
    const timer = setTimeout(() => {
      call('bible.suggest', { query, translation }).then((s) => { if (current) { setSuggestions(s); setActive(-1); } }, () => { if (current) setSuggestions([]); });
    }, DEBOUNCE_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [query, translation, open]);

  /** After Enter the arrow keys move through what was found, unless the operator has gone back to the search or typed. */
  const commit = async (patch: Parameters<typeof runSearch>[0] = {}): Promise<void> => {
    setOpen(false);
    const asked = searchFocusCount();
    await runSearch(patch);
    const searched = patch.query ?? query;
    requestAnimationFrame(() => {
      if (asked === searchFocusCount() && document.activeElement === input.current && useBible.getState().query === searched) (document.getElementById('search-results') ?? document.getElementById('scripture-reader'))?.focus();
    });
  };
  const choose = (s: Suggestion): void => {
    if (s.kind === 'book') { useBible.setState({ query: s.query }); input.current?.focus(); return; } // now add a chapter
    void commit({ query: s.query, mode: 'auto' });
  };
  const shown = open && suggestions.length > 0;
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
      <div className="relative min-w-0 flex-1">
        <Search size={14} className="pointer-events-none absolute left-2.5 top-2 text-ink-faint" />
        <input ref={input} id="scripture-search" className="field w-full !pl-8 !pr-8" placeholder="Search: John 3:16, or words from a verse" autoComplete="off" maxLength={300}
          role="combobox" aria-label="Search scripture" aria-expanded={shown} aria-controls="search-suggestions" aria-activedescendant={active >= 0 ? `suggestion-${active}` : undefined}
          value={query}
          onChange={(e) => { useBible.setState({ query: e.target.value }); setOpen(true); }}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!shown) { setOpen(true); return; }
              const n = suggestions.length + 1;
              setActive((a) => ((a + 1 + (e.key === 'ArrowDown' ? 1 : -1) + n) % n) - 1);
            } else if (e.key === 'Enter' && !e.ctrlKey) {
              e.preventDefault();
              const chosen = shown ? suggestions[active] : undefined;
              if (chosen) choose(chosen); else void commit();
            } else if (e.key === 'Escape') { if (shown) setOpen(false); else { closeResults(); input.current?.blur(); } }
          }} />
        {query && <IconButton label="Clear search" className="absolute right-0.5 top-0.5 !h-6 !w-6" onMouseDown={(e) => e.preventDefault()} onClick={() => { useBible.setState({ query: '' }); closeResults(); input.current?.focus(); }}><X size={13} /></IconButton>}
        {shown && (
          <ul id="search-suggestions" role="listbox" aria-label="Suggestions" className="absolute inset-x-0 top-8 z-30 rounded-md border border-line-strong bg-raised p-1 shadow-xl shadow-black/40">
            {suggestions.map((s, i) => {
              const Icon = ICONS[s.kind];
              return (
                <li key={`${s.kind}${s.label}`} id={`suggestion-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); choose(s); }} onMouseMove={() => setActive(i)}
                  className={`flex h-7 items-center gap-2.5 rounded px-2 ${i === active ? 'bg-hover' : ''}`}>
                  <Icon size={13} className="shrink-0 text-ink-faint" /><span className="shrink-0">{s.label}</span><span className="truncate text-ink-faint">{s.detail}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <select className="field w-32" aria-label="Search mode" value={mode} onChange={(e) => { const next = e.target.value as SearchMode; if (results) void runSearch({ mode: next }); else useBible.setState({ mode: next }); }}>
        {MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <select className="field w-36" aria-label="Search in book" value={bookFilter ?? ''} onChange={(e) => { const next = e.target.value ? Number(e.target.value) : null; if (results) void runSearch({ bookFilter: next }); else useBible.setState({ bookFilter: next }); }}>
        <option value="">All books</option>
        {books.map((b) => <option key={b.bookNumber} value={b.bookNumber}>{b.name}</option>)}
      </select>
      <select className="field w-20" aria-label="Search translation" value={translation} onChange={(e) => void setTranslation(e.target.value)}>
        {translations.map((t) => <option key={t.code} value={t.code}>{t.code}</option>)}
      </select>
    </div>
  );
}
