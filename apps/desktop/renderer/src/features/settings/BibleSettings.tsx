import { BANNERS, BIBLE_OPENING_SECONDS, BIBLE_PRESETS, REVEAL_FONTS, bibleClosesAt, type BibleReveal as Config } from '@studio/shared';
import { useEffect, useRef, useState } from 'react';
import { Button, Segmented } from '../../components/controls';
import { Check, Choice, Colour, Slider } from '../../components/fields';
import { themes as banners } from '../../bibleBook/band';
import { BibleReveal } from '../../components/stage/BibleReveal';
import { updateSettings, useApp } from '../../stores/app';
import { useUi } from '../../stores/ui';
import { OVER_VIDEO, Row } from './SettingsView';

const COVERS = [['Burgundy', '#65091c'], ['Black', '#15120f'], ['Royal blue', '#14306e'], ['Forest green', '#123f2c'], ['Brown', '#4d2a16']] as const;

// name, reference colour, verse colour
const INKS = [['Gold and ivory', '#f0cf86', '#fbf3e4'], ['White', '#ffffff', '#ffffff'], ['Silver', '#d5dbe3', '#f4f6f9'], ['Rose gold', '#f0b9a4', '#fdf0ea'], ['Sky blue', '#a9d2f5', '#f2f8fd'], ['All gold', '#f6d78f', '#f3dca6']] as const;

/** The Bible beside scripture. It is tried here first; the output is not touched. */
export function BibleSettings() {
  const settings = useApp((s) => s.settings);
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
  const preset = BIBLE_PRESETS.find(({ look }) => Object.entries(look).every(([k, v]) => draft[k as keyof Config] === v))?.name ?? '';
  const ownBanner = draft.banner.startsWith('#');
  const ink = INKS.find(([, reference, text]) => draft.referenceColour === reference && draft.textColour === text)?.[0] ?? '';
  return <>
    <p className="pb-3 text-ink-soft">A Bible rises onto a banner at the bottom, opens beside the scripture, then closes. Turn it on in Production with “Scripture over video, With Bible”.</p>
    <div data-testid="bible-preview" className="relative aspect-video max-w-2xl overflow-hidden rounded border border-line-strong bg-[linear-gradient(160deg,#56616b,#2b3137)]">
      <BibleReveal slide={since === null ? null : OVER_VIDEO} scale={settings.scriptureScale} sizes={settings.scriptureSizes} config={draft} since={since} />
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
    <Row label="Banner" hint="The patterned cloth behind the Bible and the words. Its size is a share of the picture's height, and the Bible and words follow it.">
      <div className="max-w-md space-y-1.5">
        <div className="flex min-h-7 items-center gap-2"><span className="w-28 shrink-0 text-ink-soft">Colour</span>{BANNERS.map((key) => <button key={key} type="button" title={banners[key]!.name} aria-label={`${banners[key]!.name} banner`} aria-pressed={draft.banner === key} onClick={() => set({ banner: key })} className={`h-5 w-7 rounded-sm border-2 border-[#d9ad54] ${draft.banner === key ? 'outline-2 outline-offset-1 outline-accent' : ''}`} style={{ background: banners[key]!.light }} />)}</div>
        <Colour label="Any colour" value={ownBanner ? draft.banner : '#7a3b12'} onChange={(banner) => set({ banner })} />
        <Slider label="Banner size" value={Math.round(draft.bannerHeight * 100)} min={18} max={50} step={1} unit="%" onChange={(n) => set({ bannerHeight: n / 100 })} />
        <Slider label="Strength" value={Math.round(draft.bannerStrength * 100)} min={30} max={100} step={5} unit="%" onChange={(n) => set({ bannerStrength: n / 100 })} />
      </div>
    </Row>
    <Row label="Words" hint="Only for scripture beside the Bible. Themes set the rest.">
      <div className="max-w-md space-y-1.5">
        <Choice label="Font" value={draft.font} options={REVEAL_FONTS.map((f) => [f, f] as const)} onChange={(font) => set({ font })} />
        <Choice label="Lettering" value={ink} options={[...(ink ? [] : [['', 'My own'] as const]), ...INKS.map(([n]) => [n, n] as const)]} onChange={(name) => { const found = INKS.find(([n]) => n === name); if (found) set({ referenceColour: found[1], textColour: found[2] }); }} />
        <Colour label="Reference colour" value={draft.referenceColour} onChange={(referenceColour) => set({ referenceColour })} />
        <Colour label="Verse colour" value={draft.textColour} onChange={(textColour) => set({ textColour })} />
        <Button tone="quiet" onClick={() => useUi.setState({ settingsSection: 'projection' })}>Change the sizes</Button>
      </div>
    </Row>
  </>;
}
