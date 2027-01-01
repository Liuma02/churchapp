import type { DatabasePhase } from '@studio/shared';
import { Component, useEffect, type ComponentType, type ReactNode } from 'react';
import { Button, Empty, Spinner } from '../components/controls';
import { MediaContext } from '../components/stage/MediaContext';
import { ContextMenu, Dialog, Toasts } from '../components/overlays';
import { AudioView } from '../features/audio/AudioView';
import { BibleView } from '../features/bible/BibleView';
import { CamerasView } from '../features/cameras/CamerasView';
import { HomeView } from '../features/dashboard/HomeView';
import { GraphicsView } from '../features/graphics/GraphicsView';
import { MediaProbe, MediaView } from '../features/media/MediaView';
import { ProductionView } from '../features/production/ProductionView';
import { RecordingsView } from '../features/recordings/RecordingsView';
import { PresentationsView } from '../features/presentations/PresentationsView';
import { SettingsView } from '../features/settings/SettingsView';
import { useShortcuts } from '../hooks/useShortcuts';
import { LiveBar } from '../layouts/LiveBar';
import { Sidebar } from '../layouts/Sidebar';
import { loadApp, useApp } from '../stores/app';
import { loadBible } from '../stores/bible';
import { loadPresentations } from '../stores/presentations';
import { listenToProduction, loadProduction, useProduction } from '../stores/production';
import { useUi, type View } from '../stores/ui';

const VIEWS: Record<View, ComponentType> = {
  home: HomeView, production: ProductionView, cameras: CamerasView, bible: BibleView, presentations: PresentationsView,
  graphics: GraphicsView, audio: AudioView, recordings: RecordingsView, media: MediaView, settings: SettingsView,
};

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() {
    if (!this.state.error) return this.props.children;
    return <Empty title="This page ran into a problem" action={<Button tone="accent" onClick={() => this.setState({ error: null })}>Try again</Button>}>{this.state.error.message}. The output is not affected.</Empty>;
  }
}

function Starting({ phase }: { phase: DatabasePhase }) {
  if (phase.phase === 'error') {
    return <Empty title="The database could not be opened" action={<><Button tone="accent" onClick={() => void window.studio.database.retry()}>Try again</Button><Button onClick={() => void window.studio.system.reveal('database')}>Open database folder</Button><Button onClick={() => void window.studio.system.resetLocation('database')}>Use the standard folder</Button></>}>{phase.message}</Empty>;
  }
  if (phase.phase === 'importing') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <p className="font-medium">Preparing the Bible for first use</p>
        <div role="progressbar" aria-label="Bible import" aria-valuemin={0} aria-valuemax={phase.total} aria-valuenow={phase.done} className="h-1.5 w-72 overflow-hidden rounded-full bg-raised">
          <div className="h-full bg-accent" style={{ width: `${phase.total ? (phase.done / phase.total) * 100 : 0}%` }} />
        </div>
        <p className="tabular-nums text-ink-soft">{phase.label}{phase.total > 0 && `, ${phase.done.toLocaleString()} of ${phase.total.toLocaleString()} verses`}</p>
      </div>
    );
  }
  return <Spinner label="Opening the database" />;
}

export function App() {
  const phase = useApp((s) => s.phase);
  const loaded = useApp((s) => s.loaded);
  const appearance = useApp((s) => s.settings.appearance);
  const view = useUi((s) => s.view);
  const media = useProduction((s) => s.library.media);
  const Page = VIEWS[view];
  useShortcuts();

  useEffect(() => {
    const onPhase = (next: DatabasePhase): void => {
      useApp.setState({ phase: next });
      if (next.phase === 'ready') void loadApp().then(() => Promise.all([loadBible(), loadPresentations(), loadProduction()]));
    };
    const stops = [
      listenToProduction(),
      window.studio.database.onPhase(onPhase),
      window.studio.output.onState((output) => useApp.setState({ output })),
      window.studio.system.onDisplays((displays) => useApp.setState({ displays })),
    ];
    void window.studio.database.phase().then((now) => { if (useApp.getState().phase.phase === 'starting') onPhase(now); });
    return () => stops.forEach((stop) => stop());
  }, []);
  useEffect(() => { document.documentElement.dataset.appearance = appearance; }, [appearance]);

  // Once loaded, the interface stays up while the database process restarts.
  const usable = loaded && phase.phase !== 'error';
  return (
    <div className="flex h-full flex-col">
      <header className="drag flex h-9 shrink-0 items-center border-b border-line bg-chrome pl-4 text-ink-soft"><span className="font-semibold text-ink">Production Studio</span></header>
      <div className="flex min-h-0 flex-1">
        {usable && <Sidebar />}
        <main className="min-w-0 flex-1">
          {!usable ? <Starting phase={phase} /> : (
            <MediaContext.Provider value={media}><ErrorBoundary key={view}><Page /></ErrorBoundary></MediaContext.Provider>
          )}
        </main>
      </div>
      {usable && <MediaContext.Provider value={media}><LiveBar /><MediaProbe /></MediaContext.Provider>}
      <ContextMenu /><Dialog /><Toasts />
    </div>
  );
}
