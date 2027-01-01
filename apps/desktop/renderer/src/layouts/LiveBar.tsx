import { ChevronLeft, ChevronRight, Circle, EyeOff, Minus, Plus, MonitorUp, MonitorX } from 'lucide-react';
import { StageThumbnail } from '../components/ScriptureStage';
import { Button, IconButton } from '../components/controls';
import { shortcutFor } from '../hooks/useShortcuts';
import { themeFor, updateSettings, useApp } from '../stores/app';
import { sendOutput } from '../stores/output';
import { useProduction } from '../stores/production';
import { attempt } from '../stores/ui';

const SCALE = { min: 0.4, max: 2.5, step: 0.05 };
/** Changes the size of everything projected, at once. */
function ScriptureSize() {
  const scale = useApp((s) => s.settings.scriptureScale);
  const set = (next: number): void => void updateSettings({ scriptureScale: Math.round(Math.min(SCALE.max, Math.max(SCALE.min, next)) * 100) / 100 });
  return (
    <div role="group" aria-label="Scripture size" className="flex items-center">
      <IconButton label="Smaller scripture" disabled={scale <= SCALE.min} onClick={() => set(scale - SCALE.step)}><Minus size={14} /></IconButton>
      <button type="button" data-testid="scripture-scale" title="Scripture size on the output. Click for 100%." className="h-7 w-14 rounded tabular-nums text-ink-soft hover:bg-hover hover:text-ink" onClick={() => set(1)}>{Math.round(scale * 100)}%</button>
      <IconButton label="Larger scripture" disabled={scale >= SCALE.max} onClick={() => set(scale + SCALE.step)}><Plus size={14} /></IconButton>
    </div>
  );
}

/** Always visible: what the congregation sees now, and the controls that change it. */
export function LiveBar() {
  const output = useApp((s) => s.output);
  const themes = useApp((s) => s.themes);
  const settings = useApp((s) => s.settings);
  const scene = useProduction((s) => s.library.scenes.find((x) => x.id === s.state.program)?.name);
  const recording = useProduction((s) => s.state.recording.status === 'on');
  const { deck, index, live } = output;
  const slide = deck?.slides[index] ?? null;
  const onScreen = live && output.window === 'ready';
  const theme = themeFor(themes, slide?.themeId, settings.defaultThemeId);
  const toggle = (): void => void attempt(async () => useApp.setState({ output: await (output.window === 'closed' ? window.studio.output.open() : window.studio.output.close()) }));
  return (
    <footer aria-label="Output" className="flex h-12 shrink-0 items-center gap-3 border-t border-line bg-chrome px-3">
      <div className={`w-[60px] shrink-0 overflow-hidden rounded-sm border ${onScreen ? 'border-live' : 'border-line-strong'}`}>
        {theme && <StageThumbnail slide={live ? slide : null} theme={theme} scale={settings.scriptureScale} sizes={settings.scriptureSizes} />}
      </div>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-2">
          <span data-testid="live-status" className={`font-semibold ${onScreen || (scene && output.window === 'ready') ? 'text-live' : 'text-ink-soft'}`}>{output.window === 'closed' ? 'Output closed' : output.window === 'opening' ? 'Opening output' : live || scene ? 'Live' : 'Output clear'}</span>
          {recording && <span className="flex items-center gap-1 text-live"><Circle size={9} className="fill-live" />Recording</span>}
          {scene && <span className="max-w-40 truncate text-ink-soft">{scene}</span>}
          {slide && <span data-testid="live-reference" className={`truncate ${live ? 'text-ink' : 'text-ink-faint'}`}>{slide.reference}</span>}
        </div>
        <div className="truncate text-ink-faint">
          {[deck && `${deck.source.kind === 'presentation' ? deck.source.name : 'From the Bible'}, ${index + 1} of ${deck.slides.length}`, output.window !== 'closed' && `${output.displayLabel} (${output.mode === 'fullscreen' ? 'full screen' : 'window'})`].filter(Boolean).join(' · ') || 'Project a verse or a slide to open the output.'}
        </div>
      </div>
      <div className="flex items-center gap-1">
        <IconButton label={`Previous slide (${shortcutFor(settings, 'output.previous')})`} disabled={!deck || index === 0} onClick={() => void sendOutput({ type: 'PREVIOUS_SLIDE' })}><ChevronLeft size={17} /></IconButton>
        <IconButton label={`Next slide (${shortcutFor(settings, 'output.next')})`} disabled={!deck || index >= deck.slides.length - 1} onClick={() => void sendOutput({ type: 'NEXT_SLIDE' })}><ChevronRight size={17} /></IconButton>
      </div>
      <ScriptureSize />
      <Button disabled={!live} title={`Clear output (${shortcutFor(settings, 'output.clear')})`} onClick={() => void sendOutput({ type: 'CLEAR_OUTPUT' })}><EyeOff size={14} />Clear</Button>
      <Button onClick={toggle}>{output.window === 'closed' ? <><MonitorUp size={14} />Open output</> : <><MonitorX size={14} />Close output</>}</Button>
    </footer>
  );
}
