import { FONT_FAMILIES, THEME_DESIGNS, themeSchema, type LiveSlide, type Theme } from '@studio/shared';
import { useState } from 'react';
import { RectEditor } from '../../components/RectEditor';
import { Check, Choice, Colour, Field, PlaceFields, Slider } from '../../components/fields';
import { ScriptureStage, StageThumbnail } from '../../components/ScriptureStage';
import { Button } from '../../components/controls';
import { unwrap } from '../../hooks/api';
import { updateSettings, useApp } from '../../stores/app';
import { importMedia, useProduction } from '../../stores/production';
import { attempt, confirmDialog, notify } from '../../stores/ui';

const SAMPLE: LiveSlide = {
  id: 'sample', reference: 'Psalm 23:1-2', translation: 'KJV', themeId: null, display: { showReference: true, showVerseNumbers: true, fontScale: 1 },
  verses: [{ chapter: 23, verse: 1, text: 'The LORD is my shepherd; I shall not want.' }, { chapter: 23, verse: 2, text: 'He maketh me to lie down in green pastures: he leadeth me beside the still waters.' }],
};

const DESIGNS: Record<Theme['design'], string> = { plain: 'Plain', glow: 'Glow', vignette: 'Dark edges', bands: 'Diagonal bands', frame: 'Fine frame', horizon: 'Horizon' };
const GROUP = 'heading col-span-2 border-t border-line pb-0.5 pt-3 first:border-0 first:pt-0';

export function ThemeEditor() {
  const themes = useApp((s) => s.themes);
  const defaultId = useApp((s) => s.settings.defaultThemeId);
  const media = useProduction((s) => s.library.media).filter((m) => m.kind !== 'audio' && m.playable !== false);
  const [id, setId] = useState(defaultId);
  const [draft, setDraft] = useState<Theme | null>(null);
  const entry = themes.find((t) => t.theme.id === id) ?? themes[0];
  if (!entry) return null;
  const theme = draft?.id === entry.theme.id ? draft : entry.theme;
  const valid = themeSchema.safeParse(theme);
  const edited = theme !== entry.theme;

  const select = (next: string): void => { setId(next); setDraft(null); };
  const edit = (patch: Partial<Theme>): void => setDraft({ ...theme, ...patch });
  const save = (next: Theme, message: string): Promise<unknown> => attempt(async () => {
    useApp.setState({ themes: unwrap(await window.studio.themes.save(next)) });
    select(next.id);
    notify(message);
  });
  const duplicate = (): void => {
    const base = entry.theme.id.replace(/-copy-\d+$/, '');
    let n = 1;
    while (themes.some((t) => t.theme.id === `${base}-copy-${n}`)) n += 1;
    void save({ ...theme, id: `${base}-copy-${n}`, name: `${entry.theme.name.replace(/ copy \d+$/, '')} copy ${n}` }, 'Theme duplicated. You can now change it.');
  };
  const remove = async (): Promise<void> => {
    if (!(await confirmDialog(`Delete “${entry.theme.name}”?`, 'Slides that use it will use the default theme instead.', 'Delete'))) return;
    await attempt(async () => {
      useApp.setState({ themes: unwrap(await window.studio.themes.remove(entry.theme.id)) });
      if (defaultId === entry.theme.id) await updateSettings({ defaultThemeId: 'classic-church' });
      select('classic-church');
    });
  };
  const number = (label: string, value: number, min: number, max: number, step: number, set: (n: number) => void) => <Slider label={label} value={value} min={min} max={max} step={step} onChange={set} />;
  const colour = (label: string, value: string, set: (c: string) => void) => <Colour label={label} value={value} onChange={set} />;
  const choice = <T extends string>(label: string, value: T, options: ReadonlyArray<readonly [T, string]>, set: (v: T) => void) => <Choice label={label} value={value} options={options} onChange={set} />;
  const margin = (side: keyof Theme['safeMargins'], label: string) => number(label, theme.safeMargins[side], 0, 30, 1, (n) => edit({ safeMargins: { ...theme.safeMargins, [side]: n } }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
        {themes.map((t) => (
          <button key={t.theme.id} type="button" aria-pressed={t.theme.id === entry.theme.id} onClick={() => select(t.theme.id)} className={`rounded border p-1 text-left ${t.theme.id === entry.theme.id ? 'border-accent bg-raised' : 'border-line hover:border-line-strong'}`}>
            <StageThumbnail slide={SAMPLE} theme={t.theme} /><span className="block truncate px-1 pt-1">{t.theme.name}</span><span className="block px-1 text-ink-faint">{t.theme.id === defaultId ? 'Default' : t.builtIn ? 'Built in' : 'Yours'}</span>
          </button>
        ))}
      </div>
      <div data-testid="theme-preview" className="relative aspect-video max-w-2xl overflow-hidden rounded border border-line-strong"><ScriptureStage slide={SAMPLE} theme={theme} />{!entry.builtIn && <RectEditor label="Scripture area" rect={theme.area} onChange={(area) => edit({ area })} />}</div>
      <div className="flex flex-wrap items-center gap-2">
        <Button tone="accent" disabled={entry.theme.id === defaultId} onClick={() => void updateSettings({ defaultThemeId: entry.theme.id })}>Use as default</Button>
        <Button onClick={duplicate}>Duplicate</Button>
        {!entry.builtIn && <><Button disabled={!edited || !valid.success} onClick={() => void save(theme, 'Theme saved')}>Save changes</Button>{edited && <Button tone="quiet" onClick={() => setDraft(null)}>Discard changes</Button>}<Button tone="quiet" onClick={() => void remove()}>Delete</Button></>}
      </div>
      {entry.builtIn ? <p className="text-ink-soft">{entry.theme.description} Built-in themes stay as they are. Duplicate one to change its size, place, background and design.</p> : (
        <fieldset className="grid max-w-3xl grid-cols-2 gap-x-8 gap-y-1.5">
          <h3 className={GROUP}>Text</h3>
          <Field label="Name"><input className="field min-w-0 flex-1" aria-label="Theme name" maxLength={120} value={theme.name} onChange={(e) => edit({ name: e.target.value })} /></Field>
          {choice('Font', theme.fontFamily, FONT_FAMILIES.map((f) => [f, f] as const), (fontFamily) => edit({ fontFamily }))}
          {number('Font size', theme.fontSize, 2, 16, 0.2, (fontSize) => edit({ fontSize }))}
          {number('Font weight', theme.fontWeight, 300, 800, 50, (fontWeight) => edit({ fontWeight }))}
          {number('Line height', theme.lineHeight, 1, 2.2, 0.02, (lineHeight) => edit({ lineHeight }))}
          {choice('Alignment', theme.textAlign, [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], (textAlign) => edit({ textAlign }))}
          {choice('Position', theme.verticalAlign, [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], (verticalAlign) => edit({ verticalAlign }))}
          {choice('Verse numbers', theme.verseNumberStyle, [['superscript', 'Raised'], ['inline', 'In line'], ['hidden', 'Hidden']], (verseNumberStyle) => edit({ verseNumberStyle }))}
          {choice('Reference', theme.referencePosition, [['above', 'Above the text'], ['below', 'Below the text']], (referencePosition) => edit({ referencePosition }))}
          {choice('Decoration', theme.decoration, [['none', 'None'], ['rule', 'Short rule'], ['bar', 'Side bar']], (decoration) => edit({ decoration }))}
          {choice('Shadow', theme.textShadow, [['none', 'None'], ['soft', 'Soft'], ['strong', 'Strong']], (textShadow) => edit({ textShadow }))}
          {choice('Capitals', theme.textCase, [['normal', 'As written'], ['upper', 'All capitals']], (textCase) => edit({ textCase }))}
          {colour('Text colour', theme.textColour, (textColour) => edit({ textColour }))}
          {colour('Accent colour', theme.accentColour, (accentColour) => edit({ accentColour }))}
          <h3 className={GROUP}>Background and design</h3>
          {choice('Design', theme.design, THEME_DESIGNS.map((d) => [d, DESIGNS[d]] as const), (design) => edit({ design }))}
          {colour('Background', theme.backgroundColour, (backgroundColour) => edit({ backgroundColour }))}
          <Field label="Gradient"><input type="checkbox" aria-label="Use a gradient" className="accent-(--accent)" checked={theme.backgroundColourEnd !== null} onChange={(e) => edit({ backgroundColourEnd: e.target.checked ? '#000000' : null })} />{theme.backgroundColourEnd && <input type="color" aria-label="Gradient end colour" className="h-6 w-10 rounded border border-line-strong bg-transparent" value={theme.backgroundColourEnd} onChange={(e) => edit({ backgroundColourEnd: e.target.value })} />}</Field>
          <Field label="Picture"><select aria-label="Background picture" className="field min-w-0 flex-1" value={theme.backgroundMediaId ?? ''} onChange={(e) => edit({ backgroundMediaId: e.target.value ? Number(e.target.value) : null })}><option value="">None</option>{media.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select><Button onClick={() => void importMedia()}>Add file</Button></Field>
          {theme.backgroundMediaId !== null && <Slider label="Darken picture" value={Math.round(theme.backgroundDim * 100)} min={0} max={100} step={1} unit="%" onChange={(n) => edit({ backgroundDim: n / 100 })} />}
          <h3 className={GROUP}>Box behind the text</h3>
          <Check label="Box" text="Show a box" checked={theme.panelColour !== null} onChange={(on) => edit({ panelColour: on ? '#000000' : null })} />
          {theme.panelColour && <>{colour('Box colour', theme.panelColour, (panelColour) => edit({ panelColour }))}<Slider label="Box opacity" value={Math.round(theme.panelOpacity * 100)} min={0} max={100} step={1} unit="%" onChange={(n) => edit({ panelOpacity: n / 100 })} />{number('Rounded corners', theme.panelRadius, 0, 10, 0.5, (panelRadius) => edit({ panelRadius }))}</>}
          <h3 className={GROUP}>Size and place on the screen</h3>
          <div className="col-span-2 text-ink-faint">Drag the outline in the picture above, or use these. Margins are inside the area.</div>
          <PlaceFields rect={theme.area} onChange={(area) => edit({ area })} />
          {margin('top', 'Top margin')}{margin('bottom', 'Bottom margin')}{margin('left', 'Left margin')}{margin('right', 'Right margin')}
        </fieldset>
      )}
    </div>
  );
}
