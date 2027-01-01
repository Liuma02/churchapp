import { BIBLE_OPENING_SECONDS, BIBLE_PRESETS, bibleClosesAt, type BibleReveal as Config } from '@studio/shared';
import { useEffect, useRef, useState } from 'react';
import { Button, Segmented } from '../../components/controls';
import { Check, Choice, Colour, Slider } from '../../components/fields';
import { BibleReveal } from '../../components/stage/BibleReveal';
import { themeFor, updateSettings, useApp } from '../../stores/app';
import { useUi } from '../../stores/ui';
import { OVER_VIDEO, Row } from './SettingsView';

const COVERS = [['Burgundy', '#65091c'], ['Black', '#15120f'], ['Royal blue', '#14306e'], ['Forest green', '#123f2c'], ['Brown', '#4d2a16']] as const;

/** The Bible beside scripture. It is tried here first; the output is not touched. */
export function BibleSettings() {
  const { settings, themes } = useApp();
  const theme = themeFor(themes, settings.defaultThemeId);
  const [draft, setDraft] = useState(settings.bibleReveal);
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [since, setSince] = useState<number | null>(null);
  const set = (patch: Partial<Config>): void => {
    const next = { ...draft, ...patch };
    setDraft(next);
    clearTimeout(saving.current);
    saving.current = setTimeout(() => void updateSettings({ bibleReveal: next }), 150);
  };
  useEffect(() => {
    if (since === null) return;
    const closesAt = bibleClosesAt(draft, since, since);
    if (closesAt === null) return;
    const timer = setTimeout(() => setSince(null), Math.max(0, closesAt - Date.now()));
    return () => clearTimeout(timer);
  }, [since, draft]);
  if (!theme) return null;
  const preset = BIBLE_PRESETS.find(({ look }) => Object.entries(look).every(([k, v]) => draft[k as keyof Config] === v))?.name ?? '';
  return <>
    <p className="pb-3 text-ink-soft">A Bible rises at the bottom left, opens beside the scripture, then closes. Turn it on in Production with “Scripture over video, With Bible”.</p>
    <div data-testid="bible-preview" className="relative aspect-video max-w-2xl overflow-hidden rounded border border-line-strong bg-[linear-gradient(160deg,#56616b,#2b3137)]">
      <BibleReveal slide={since === null ? null : OVER_VIDEO} theme={theme} scale={settings.scriptureScale} config={draft} since={since} />
    </div>
    <div className="flex items-center gap-2 pb-2 pt-2"><Button onClick={() => setSince(since === null ? Date.now() : null)}>{since === null ? 'Play preview' : 'Close the Bible'}</Button><span className="text-ink-faint">Only here. Nothing goes to the output.</span></div>
    <Row label="Look">
      <div className="max-w-md space-y-1.5">
        <Choice label="Preset" value={preset} options={[...(preset ? [] : [['', 'My own'] as const]), ...BIBLE_PRESETS.map((p) => [p.name, p.name] as const)]} onChange={(name) => { const found = BIBLE_PRESETS.find((p) => p.name === name); if (found) set(found.look); }} />
        <div className="flex min-h-7 items-center gap-3"><span className="w-28 shrink-0 text-ink-soft">Cover</span>{COVERS.map(([name, colour]) => <button key={colour} type="button" title={name} aria-label={`${name} cover`} aria-pressed={draft.coverColour === colour} onClick={() => set({ coverColour: colour })} className={`h-7 w-5 rounded-sm border-2 ${draft.coverColour === colour ? 'outline-2 outline-offset-1 outline-accent' : ''}`} style={{ background: colour, borderColor: draft.goldColour }} />)}</div>
        <Colour label="Cover colour" value={draft.coverColour} onChange={(coverColour) => set({ coverColour })} />
        <Colour label="Gold colour" value={draft.goldColour} onChange={(goldColour) => set({ goldColour })} />
        <Slider label="Book size" value={Math.round(draft.size * 100)} min={70} max={150} step={5} unit="%" onChange={(n) => set({ size: n / 100 })} />
        <Slider label="Glow" value={Math.round(draft.glow * 100)} min={0} max={100} step={5} unit="%" onChange={(n) => set({ glow: n / 100 })} />
      </div>
    </Row>
    <Row label="Timing" hint={`Opening takes ${(BIBLE_OPENING_SECONDS / draft.speed).toFixed(1)} seconds. A new verse starts the wait again.`}>
      <div className="max-w-md space-y-1.5">
        <Check label="Stay open" text="Until I clear the scripture" checked={draft.keepOpen} onChange={(keepOpen) => set({ keepOpen })} />
        {!draft.keepOpen && <Slider label="Closes after" value={draft.holdSeconds} min={2} max={60} step={1} unit=" s" onChange={(holdSeconds) => set({ holdSeconds })} />}
        <Slider label="Speed" value={draft.speed} min={0.5} max={2} step={0.1} unit="×" onChange={(speed) => set({ speed })} />
      </div>
    </Row>
    <Row label="Quality" hint="Choose Light if the picture stutters."><Segmented label="Quality" value={draft.quality} options={[['standard', 'Standard'], ['light', 'Light']]} onChange={(quality) => set({ quality })} /></Row>
    <Row label="Words" hint="Fonts, colours and the box behind the words come from the theme."><Button onClick={() => useUi.setState({ settingsSection: 'themes' })}>Open themes</Button></Row>
  </>;
}
