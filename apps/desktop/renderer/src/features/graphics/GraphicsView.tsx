import { FONT_FAMILIES, GRAPHIC_KINDS, graphicConfigSchema, type Graphic, type GraphicConfig, type GraphicKind } from '@studio/shared';
import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Empty, Hint, PanelHeader } from '../../components/controls';
import { Choice, Colour, Field, PlaceFields, Slider } from '../../components/fields';
import { RectEditor } from '../../components/RectEditor';
import { GraphicView } from '../../components/stage/GraphicView';
import { edit, importMedia, produce, useProduction } from '../../stores/production';
import { confirmDialog, useUi } from '../../stores/ui';

const KINDS: Record<GraphicKind, string> = { 'lower-third': 'Lower third', title: 'Title', ticker: 'Ticker', logo: 'Logo', countdown: 'Countdown', html: 'Custom HTML' };
const STARTERS: Record<GraphicKind, Partial<GraphicConfig>> = {
  'lower-third': { text: 'Name', subtext: 'Role', position: 'bottom-left', size: 5 },
  title: { text: 'Welcome', subtext: '', position: 'center', size: 11, backgroundOpacity: 0 },
  ticker: { text: 'Welcome to our service.', position: 'bottom-center', size: 4.5 },
  logo: { position: 'top-right', size: 12, animation: 'fade' },
  countdown: { text: 'Starting soon', position: 'center', size: 16, backgroundOpacity: 0.6, animation: 'fade' },
  html: { animation: 'fade', html: '<style>\n  .box { position: absolute; left: 5%; bottom: 8%; padding: 1.2vw 2vw; background: #16181be6; font-size: 3vw; }\n</style>\n<div class="box">Your text</div>' },
};
const POSITIONS = [['top-left', 'Top left'], ['top-right', 'Top right'], ['center', 'Centre'], ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'], ['custom', 'Custom size and place']] as const;

function Editor({ graphic }: { graphic: Graphic }) {
  const media = useProduction((s) => s.library.media);
  const live = useProduction((s) => s.state.liveGraphics.some((g) => g.id === graphic.id));
  const [draft, setDraft] = useState(graphic);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<Graphic | null>(null);
  const flush = (): void => { clearTimeout(timer.current); const next = pending.current; pending.current = null; if (next?.name.trim()) void edit('graphics.save', next); };
  useEffect(() => flush, []);
  const change = (next: Graphic): void => { setDraft(next); pending.current = next; clearTimeout(timer.current); timer.current = setTimeout(flush, 250); };
  const set = (patch: Partial<GraphicConfig>): void => change({ ...draft, config: { ...draft.config, ...patch } });
  const { kind, config: c } = draft;
  const worded = kind !== 'logo' && kind !== 'html';
  const images = media.filter((m) => m.kind === 'image');
  return (
    <div className="min-w-0 flex-1 overflow-y-auto p-4">
      <div className="flex max-w-4xl items-center gap-2 pb-3">
        <input aria-label="Graphic name" className="field w-64" maxLength={120} value={draft.name} onChange={(e) => change({ ...draft, name: e.target.value })} />
        <span className={`flex-1 ${live ? 'text-live' : 'text-ink-faint'}`}>{KINDS[kind]}{live ? ', live. Changes show at once.' : ''}</span>
        <Button tone={live ? 'default' : 'live'} onClick={() => { flush(); void produce({ type: 'SET_GRAPHIC', graphicId: graphic.id, live: !live }); }}>{live ? 'Hide' : 'Show on output'}</Button>
        <Button tone="quiet" onClick={() => void confirmDialog(`Delete “${draft.name}”?`, 'This cannot be undone.', 'Delete').then((yes) => { if (yes) { pending.current = null; void edit('graphics.delete', { id: graphic.id }); } })}>Delete</Button>
      </div>
      <div className="max-w-4xl"><div data-testid="graphic-preview" className="relative aspect-video overflow-hidden rounded border border-line-strong bg-[repeating-conic-gradient(#3a3d42_0_25%,#2f3236_0_50%)] bg-[length:28px_28px]" style={{ containerType: 'size' }}>
        <GraphicView graphic={{ kind, config: { ...c, animation: 'none' } }} since={null} />
        {c.position === 'custom' && kind !== 'html' && <RectEditor label="Graphic" rect={c.area} onChange={(area) => set({ area })} />}
      </div></div>
      <div className="mt-4 grid max-w-4xl grid-cols-2 gap-x-8 gap-y-1.5">
        {worded && <Field label={kind === 'countdown' ? 'Heading' : 'Text'}>{kind === 'title' || kind === 'ticker' ? <textarea aria-label="Text" className="field !h-16 min-w-0 flex-1 resize-none !py-1" maxLength={500} value={c.text} onChange={(e) => set({ text: e.target.value })} /> : <input aria-label="Text" className="field min-w-0 flex-1" maxLength={500} value={c.text} onChange={(e) => set({ text: e.target.value })} />}</Field>}
        {worded && kind !== 'ticker' && <Field label="Second line"><input aria-label="Second line" className="field min-w-0 flex-1" maxLength={300} value={c.subtext} onChange={(e) => set({ subtext: e.target.value })} /></Field>}
        {kind === 'countdown' && <Field label="Length"><input type="number" aria-label="Minutes" className="field w-16" min={0} max={1440} value={Math.floor(c.seconds / 60)} onChange={(e) => set({ seconds: Math.max(1, Math.min(86_400, (e.target.valueAsNumber || 0) * 60 + (c.seconds % 60))) })} />min<input type="number" aria-label="Seconds" className="field w-16" min={0} max={59} value={c.seconds % 60} onChange={(e) => set({ seconds: Math.max(1, Math.floor(c.seconds / 60) * 60 + Math.min(59, e.target.valueAsNumber || 0)) })} />s</Field>}
        {kind === 'logo' && <Field label="Image"><select aria-label="Image" className="field min-w-0 flex-1" value={c.mediaId ?? ''} onChange={(e) => set({ mediaId: e.target.value ? Number(e.target.value) : null })}><option value="">Choose an image</option>{images.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select><Button onClick={() => void importMedia()}>Add file</Button></Field>}
        {kind !== 'html' && <>
          <Choice label="Position" value={c.position} options={POSITIONS} onChange={(position) => set({ position })} />
          {!(kind === 'logo' && c.position === 'custom') && <Slider label="Size" value={c.size} min={2} max={kind === 'logo' ? 60 : 40} step={0.5} onChange={(size) => set({ size })} />}
          {c.position === 'custom' && <PlaceFields rect={c.area} onChange={(area) => set({ area })} />}
        </>}
        {worded && <>
          <Choice label="Font" value={c.fontFamily} options={FONT_FAMILIES.map((f) => [f, f] as const)} onChange={(fontFamily) => set({ fontFamily })} />
          <Colour label="Text colour" value={c.textColour} onChange={(textColour) => set({ textColour })} />
          <Colour label="Accent colour" value={c.accentColour} onChange={(accentColour) => set({ accentColour })} />
          <Colour label="Background" value={c.backgroundColour} onChange={(backgroundColour) => set({ backgroundColour })} />
          <Slider label="Background" value={Math.round(c.backgroundOpacity * 100)} min={0} max={100} step={1} unit="%" onChange={(n) => set({ backgroundOpacity: n / 100 })} />
        </>}
        <Choice label="Animation" value={c.animation} options={[['slide', 'Slide in'], ['fade', 'Fade in'], ['none', 'None']]} onChange={(animation) => set({ animation })} />
      </div>
      {kind === 'html' && <label className="mt-3 block max-w-4xl"><span className="text-ink-soft">HTML and CSS. Scripts do not run, and nothing is loaded from the internet.</span><textarea aria-label="HTML and CSS" spellCheck={false} className="field mt-1 !h-56 w-full resize-y !p-2 font-mono text-[12px]" maxLength={100_000} value={c.html} onChange={(e) => set({ html: e.target.value })} /></label>}
    </div>
  );
}

export function GraphicsView() {
  const { library, state } = useProduction();
  const openMenu = useUi((s) => s.openMenu);
  const [id, setId] = useState<number | null>(null);
  const graphic = library.graphics.find((g) => g.id === id) ?? library.graphics[0];
  const create = async (kind: GraphicKind): Promise<void> => {
    const made = await edit('graphics.save', { id: null, name: `${KINDS[kind]} ${library.graphics.filter((g) => g.kind === kind).length + 1}`, kind, config: graphicConfigSchema.parse(STARTERS[kind]) });
    const last = made?.graphics.reduce((a, b) => (b.id > a.id ? b : a));
    if (last) setId(last.id);
  };
  const add = <Button tone="quiet" onClick={(e) => openMenu(e, GRAPHIC_KINDS.map((k) => ({ label: KINDS[k], run: () => void create(k) })))}><Plus size={14} />New graphic</Button>;
  return (
    <div className="flex h-full">
      <section aria-label="Graphics" className="flex w-64 shrink-0 flex-col border-r border-line bg-panel">
        <PanelHeader title="Graphics">{add}</PanelHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {library.graphics.length === 0 && <Hint>Names, titles, tickers, logos and countdowns that go over the picture.</Hint>}
          {library.graphics.map((g) => {
            const live = state.liveGraphics.some((x) => x.id === g.id);
            return <button key={g.id} type="button" aria-pressed={g.id === graphic?.id} onClick={() => setId(g.id)} className={`block w-full border-b border-line px-3 py-1.5 text-left ${g.id === graphic?.id ? 'bg-accent-wash' : 'hover:bg-raised'}`}><span className="block truncate font-medium">{g.name}</span><span className={live ? 'text-live' : 'text-ink-faint'}>{live ? 'Live' : KINDS[g.kind]}</span></button>;
          })}
        </div>
      </section>
      {graphic ? <Editor key={graphic.id} graphic={graphic} /> : <div className="flex-1"><Empty title="No graphics yet" action={GRAPHIC_KINDS.map((k) => <Button key={k} onClick={() => void create(k)}>{KINDS[k]}</Button>)}>Choose a kind to start with.</Empty></div>}
    </div>
  );
}
