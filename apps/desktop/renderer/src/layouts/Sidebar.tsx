import { AudioLines, BookOpen, Camera, Clapperboard, Disc, House, Image, Layers, Presentation, Settings } from 'lucide-react';
import type { ComponentType } from 'react';
import { useUi, type View } from '../stores/ui';

type Item = { view: View; label: string; icon: ComponentType<{ size?: number; className?: string }> };
export const NAVIGATION: readonly Item[] = [
  { view: 'home', label: 'Home', icon: House },
  { view: 'production', label: 'Production', icon: Clapperboard },
  { view: 'cameras', label: 'Cameras', icon: Camera },
  { view: 'bible', label: 'Bible', icon: BookOpen },
  { view: 'presentations', label: 'Presentations', icon: Presentation },
  { view: 'graphics', label: 'Graphics', icon: Layers },
  { view: 'audio', label: 'Audio', icon: AudioLines },
  { view: 'recordings', label: 'Recordings', icon: Disc },
  { view: 'media', label: 'Media Library', icon: Image },
];

export function Sidebar() {
  const view = useUi((s) => s.view);
  const go = useUi((s) => s.go);
  const row = ({ view: id, label, icon: Icon }: Item) => (
    <button key={id} type="button" onClick={() => go(id)} aria-current={view === id ? 'page' : undefined}
      className={`relative flex h-8 w-full items-center gap-2.5 rounded px-2.5 text-left ${view === id ? 'bg-hover font-medium text-ink' : 'text-ink-soft hover:bg-raised hover:text-ink'}`}>
      {view === id && <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-accent" />}
      <Icon size={16} className="shrink-0" /><span className="flex-1 truncate">{label}</span>
    </button>
  );
  return (
    <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-0.5 border-r border-line bg-chrome p-2">
      {NAVIGATION.map(row)}
      <div className="flex-1" />
      {row({ view: 'settings', label: 'Settings', icon: Settings })}
    </nav>
  );
}
