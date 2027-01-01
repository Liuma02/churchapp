import type { DatabaseStatus } from '@studio/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Hint } from '../../components/controls';
import { call, messageOf } from '../../hooks/api';
import { focusSearch, shortcutFor } from '../../hooks/useShortcuts';
import { useApp } from '../../stores/app';
import { runSearch, useBible } from '../../stores/bible';
import { createPresentation, openPresentation, usePresentations } from '../../stores/presentations';
import { useProduction } from '../../stores/production';
import { useUi } from '../../stores/ui';

export function ago(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const Row = ({ term, children }: { term: string; children: ReactNode }) => <div className="flex gap-4 border-b border-line py-1.5 last:border-0"><dt className="w-32 shrink-0 text-ink-faint">{term}</dt><dd className="min-w-0 flex-1 select-text">{children}</dd></div>;

export function HomeView() {
  const { info, translations, settings } = useApp();
  const recentSearches = useBible((s) => s.recentSearches);
  const presentations = usePresentations((s) => s.list);
  const cameras = useProduction((s) => s.library.cameras.length);
  const go = useUi((s) => s.go);
  const [status, setStatus] = useState<DatabaseStatus | string | null>(null);
  useEffect(() => { call('status.get').then(setStatus, (e: unknown) => setStatus(messageOf(e))); }, []);

  const list = 'flex w-full items-baseline gap-3 border-b border-line px-3 py-1.5 text-left hover:bg-raised';
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)_300px] grid-rows-[auto_minmax(0,1fr)]">
      <div className="col-span-3 flex items-center gap-2 border-b border-line px-4 py-3">
        <h1 className="flex-1 text-[15px] font-semibold">Home</h1>
        <Button onClick={() => go('production')}>Open production</Button>
        <Button onClick={() => go('presentations')}>Open presentations</Button>
        <Button tone="accent" onClick={focusSearch} title={shortcutFor(settings, 'search.focus')}>Search the Bible</Button>
      </div>
      <section aria-labelledby="recent-searches" className="flex min-h-0 flex-col border-r border-line">
        <h2 id="recent-searches" className="heading px-3 pb-1.5 pt-3">Recent scripture searches</h2>
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-line">
          {recentSearches.length === 0 ? <Hint>Searches you run in the Bible appear here.</Hint> : recentSearches.map((h) => (
            <button key={h.id} type="button" className={list} onClick={() => void runSearch({ query: h.query, mode: h.mode ?? 'auto', bookFilter: null })}>
              <span className="min-w-0 flex-1 truncate">{h.query}</span>
              <span className="shrink-0 tabular-nums text-ink-faint">{h.resultCount === 1 ? '1 verse' : `${h.resultCount?.toLocaleString() ?? 0} verses`}</span>
              <span className="w-20 shrink-0 text-right text-ink-faint">{ago(h.createdAt)}</span>
            </button>
          ))}
        </div>
      </section>
      <section aria-labelledby="recent-presentations" className="flex min-h-0 flex-col border-r border-line">
        <h2 id="recent-presentations" className="heading px-3 pb-1.5 pt-3">Recent presentations</h2>
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-line">
          {presentations?.length === 0 && <div className="p-3 text-ink-faint">No presentations yet.<div className="mt-2"><Button onClick={() => void createPresentation().then((p) => { if (p) go('presentations'); })}>New presentation</Button></div></div>}
          {presentations?.slice(0, 20).map((p) => (
            <button key={p.id} type="button" className={list} onClick={() => { go('presentations'); void openPresentation(p.id); }}>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="shrink-0 tabular-nums text-ink-faint">{p.slideCount === 1 ? '1 slide' : `${p.slideCount} slides`}</span>
              <span className="w-20 shrink-0 text-right text-ink-faint">{ago(p.updatedAt)}</span>
            </button>
          ))}
        </div>
      </section>
      <section aria-labelledby="system-status" className="min-h-0 overflow-y-auto">
        <h2 id="system-status" className="heading px-3 pb-1.5 pt-3">System</h2>
        <dl className="border-t border-line px-3">
          <Row term="Version">{info?.version}</Row>
          <Row term="Database">
            {status === null ? 'Checking' : typeof status === 'string' ? <span className="text-live">{status}</span> : <span data-testid="database-status"><span className="text-good">Ready</span>, SQLite {status.sqliteVersion}</span>}
          </Row>
          {translations.map((t) => <Row key={t.code} term={t.name}><span data-testid="translation-status">{t.verseCount.toLocaleString()} verses</span></Row>)}
          <Row term="Cameras">{cameras === 0 ? 'None added' : cameras === 1 ? '1 added' : `${cameras} added`}</Row>
          <Row term="Network">{settings.phonesEnabled ? 'Phone cameras on the local network only. Nothing goes to the internet.' : 'Not used. Everything runs on this computer.'}</Row>
        </dl>
      </section>
    </div>
  );
}
