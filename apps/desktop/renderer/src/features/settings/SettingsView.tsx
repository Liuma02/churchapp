import { DEFAULT_SHORTCUTS, SCRIPTURE_SIZES, SHORTCUT_ACTIONS, type DatabaseStatus, type LiveSlide, type ShortcutAction } from '@studio/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RectEditor } from '../../components/RectEditor';
import { ScriptureStage } from '../../components/ScriptureStage';
import { PlaceFields, Slider } from '../../components/fields';
import { Button, Segmented } from '../../components/controls';
import { call, unwrap } from '../../hooks/api';
import { SHORTCUT_LABELS, comboOf, shortcutFor } from '../../hooks/useShortcuts';
import { loadApp, themeFor, updateSettings, useApp } from '../../stores/app';
import { loadBible, setTranslation } from '../../stores/bible';
import { loadPresentations } from '../../stores/presentations';
import { loadProduction } from '../../stores/production';
import { attempt, confirmDialog, notify, useUi } from '../../stores/ui';
import { BibleSettings } from './BibleSettings';
import { ThemeEditor } from './ThemeEditor';

export const Row = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <div className="flex items-start gap-6 border-b border-line py-3">
    <div className="w-60 shrink-0 pt-1"><div>{label}</div>{hint && <div className="mt-0.5 text-ink-faint">{hint}</div>}</div><div className="min-w-0 flex-1">{children}</div>
  </div>
);

function Appearance() {
  const settings = useApp((s) => s.settings);
  return <>
    <Row label="Colour scheme"><Segmented label="Colour scheme" value={settings.appearance} options={[['charcoal', 'Charcoal'], ['midnight', 'Midnight'], ['light', 'Light']]} onChange={(appearance) => void updateSettings({ appearance })} /></Row>
    <Row label="Bible text size" hint="Only changes the reader, not the output.">
      <div className="flex items-center gap-3"><input type="range" aria-label="Bible text size" className="w-56 accent-(--accent)" min={13} max={28} value={settings.readerFontSize} onChange={(e) => void updateSettings({ readerFontSize: Number(e.target.value) })} /><span className="tabular-nums">{settings.readerFontSize} px</span></div>
      <p className="mt-2 font-reader" style={{ fontSize: settings.readerFontSize }}>In the beginning God created the heaven and the earth.</p>
    </Row>
  </>;
}

function Scripture() {
  const { settings, translations } = useApp();
  const importFile = (): Promise<unknown> => attempt(async () => {
    const result = unwrap(await window.studio.database.importBible());
    if (!result) return;
    await loadApp();
    notify(result.status === 'unchanged' ? 'That dataset is already installed.' : `Imported ${result.verses.toLocaleString()} verses (${result.translation}).`);
  });
  return <>
    <Row label="Default translation"><select className="field w-64" aria-label="Default translation" value={settings.defaultTranslation} onChange={(e) => { const defaultTranslation = e.target.value; void updateSettings({ defaultTranslation }).then(() => setTranslation(defaultTranslation)); }}>{translations.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Row>
    {translations.map((t) => (
      <Row key={t.code} label={t.name} hint={`${t.verseCount.toLocaleString()} verses`}><dl className="select-text space-y-1 text-ink-soft"><div>{t.version}</div><div>{t.source}</div><div>{t.licence}</div></dl></Row>
    ))}
    <Row label="Import a dataset" hint="A JSON file with all 66 books; the Apocrypha is optional. It is checked before anything is stored."><Button onClick={() => void importFile()}>Choose file</Button></Row>
  </>;
}

export const OVER_VIDEO: LiveSlide = { id: 'over-video', reference: 'John 3:16', translation: 'KJV', themeId: null, display: { showReference: true, showVerseNumbers: false, fontScale: 1 }, verses: [{ chapter: 3, verse: 16, text: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.' }] };

const SIZE_SAMPLE: LiveSlide = { ...OVER_VIDEO, id: 'size-sample', reference: 'Psalm 23:1-2', display: { ...OVER_VIDEO.display, showVerseNumbers: true }, verses: [{ chapter: 23, verse: 1, text: 'The LORD is my shepherd; I shall not want.' }, { chapter: 23, verse: 2, text: 'He maketh me to lie down in green pastures.' }] };
const SIZE_PARTS = [['bookName', 'Book name'], ['text', 'Verse text'], ['numbers', 'Numbers']] as const;

function Projection() {
  const { settings, themes } = useApp();
  const theme = themeFor(themes, settings.defaultThemeId);
  const [area, setArea] = useState(settings.lowerArea);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const place = (lowerArea: typeof area): void => { setArea(lowerArea); clearTimeout(timer.current); timer.current = setTimeout(() => void updateSettings({ lowerArea }), 120); };
  if (!theme) return null;
  return <>
    <Row label="Scripture size" hint="The first slider changes everything together, the others one part each. Numbers are the chapter and verse. Long passages still shrink to fit.">
      <div className="flex items-center gap-3"><input type="range" aria-label="Scripture size" className="w-72 accent-(--accent)" min={40} max={250} step={5} value={Math.round(settings.scriptureScale * 100)} onChange={(e) => void updateSettings({ scriptureScale: Number(e.target.value) / 100 })} /><span className="w-12 tabular-nums">{Math.round(settings.scriptureScale * 100)}%</span></div>
      <div className="mt-2 w-96 space-y-1.5">
        {SIZE_PARTS.map(([part, label]) => <Slider key={part} label={label} value={Math.round(settings.scriptureSizes[part] * 100)} min={50} max={300} step={5} unit="%" onChange={(n) => void updateSettings({ scriptureSizes: { ...settings.scriptureSizes, [part]: n / 100 } })} />)}
        <Button tone="quiet" disabled={SIZE_PARTS.every(([part]) => settings.scriptureSizes[part] === 1)} onClick={() => void updateSettings({ scriptureSizes: SCRIPTURE_SIZES })}>Reset these three</Button>
      </div>
      <div data-testid="size-preview" className="mt-3 aspect-video w-96 overflow-hidden rounded border border-line-strong"><ScriptureStage slide={SIZE_SAMPLE} theme={theme} scale={settings.scriptureScale} sizes={settings.scriptureSizes} /></div>
    </Row>
    <Row label="Design and place" hint="Fonts, colours, backgrounds, and where the text sits."><Button onClick={() => useUi.setState({ settingsSection: 'themes' })}>Open themes</Button></Row>
    <Row label="Over live video" hint="Where scripture goes when “Over the picture” is chosen in Production. Drag the outline.">
      <div className="relative aspect-video w-96 overflow-hidden rounded border border-line-strong bg-[linear-gradient(160deg,#56616b,#2b3137)]"><ScriptureStage slide={OVER_VIDEO} theme={theme} scale={settings.scriptureScale} sizes={settings.scriptureSizes} lower={area} /><RectEditor label="Scripture over video" rect={area} onChange={place} /></div>
      <div className="mt-2 w-96 space-y-1.5"><PlaceFields rect={area} onChange={place} /></div>
    </Row>
  </>;
}

function Output() {
  const { settings, displays, output } = useApp();
  const only = displays.length === 1;
  return <>
    <Row label="Output display" hint="Automatic uses an external display when one is connected.">
      <select className="field w-80" aria-label="Output display" value={settings.outputDisplayId ?? ''} onChange={(e) => void updateSettings({ outputDisplayId: e.target.value ? Number(e.target.value) : null })}>
        <option value="">Automatic</option>
        {displays.map((d) => <option key={d.id} value={d.id}>{d.label}, {d.width} × {d.height}{d.primary ? ' (main display)' : ''}</option>)}
        {settings.outputDisplayId !== null && !displays.some((d) => d.id === settings.outputDisplayId) && <option value={settings.outputDisplayId}>Chosen display (not connected)</option>}
      </select>
      {only && <p className="mt-2 text-ink-soft">Only one display is connected. With Automatic, the output opens in a window so these controls stay visible.</p>}
    </Row>
    <Row label="Show output as"><Segmented label="Show output as" value={settings.outputMode} options={[['fullscreen', 'Full screen'], ['windowed', 'Window']]} onChange={(outputMode) => void updateSettings({ outputMode })} /></Row>
    <Row label="Test" hint="Press Esc on the output to close it."><Button onClick={() => void attempt(async () => useApp.setState({ output: await (output.window === 'closed' ? window.studio.output.open() : window.studio.output.close()) }))}>{output.window === 'closed' ? 'Open output' : 'Close output'}</Button></Row>
  </>;
}

function Shortcuts() {
  const settings = useApp((s) => s.settings);
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const record = (action: ShortcutAction, combo: string): void => {
    const clash = SHORTCUT_ACTIONS.find((a) => a !== action && shortcutFor(settings, a) === combo);
    if (clash) { notify(`${combo} is already used for “${SHORTCUT_LABELS[clash]}”.`, 'error'); return; }
    if (!/^(Ctrl|Alt)\+|^F\d+$|^Page|^Shift\+F\d/.test(combo)) { notify('Use Ctrl or Alt with a key, a function key, or Page Up or Page Down.', 'error'); return; }
    setRecording(null);
    void updateSettings({ shortcuts: { ...settings.shortcuts, [action]: combo } });
  };
  return <>
    <p className="pb-2 text-ink-soft">Click a shortcut, then press the new keys. Esc cancels.</p>
    <table className="w-full max-w-xl"><tbody>
      {SHORTCUT_ACTIONS.map((action) => (
        <tr key={action} className="border-b border-line"><td className="py-1">{SHORTCUT_LABELS[action]}</td><td className="py-1 text-right">
          <button type="button" aria-label={`Change shortcut for ${SHORTCUT_LABELS[action]}`} onClick={() => setRecording(action)} onBlur={() => setRecording(null)}
            onKeyDown={(e) => { if (recording !== action) return; e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') { setRecording(null); return; } const combo = comboOf(e.nativeEvent); if (combo) record(action, combo); }}
            className={`h-6 min-w-32 rounded border px-2 ${recording === action ? 'border-accent text-accent' : 'border-line-strong bg-raised'}`}>{recording === action ? 'Press keys' : shortcutFor(settings, action)}</button>
        </td></tr>
      ))}
    </tbody></table>
    <div className="pt-3"><Button disabled={SHORTCUT_ACTIONS.every((a) => shortcutFor(settings, a) === DEFAULT_SHORTCUTS[a])} onClick={() => void updateSettings({ shortcuts: {} })}>Restore defaults</Button></div>
  </>;
}

function Data() {
  const info = useApp((s) => s.info);
  const [status, setStatus] = useState<DatabaseStatus | null>(null);
  useEffect(() => { void attempt(async () => setStatus(await call('status.get'))); }, []);
  const size = (bytes: number | undefined): string => (bytes === undefined ? '' : `${(bytes / 1_048_576).toFixed(1)} MB`);
  const backup = (): Promise<unknown> => attempt(async () => { const path = unwrap(await window.studio.database.backup()); if (path) notify(`Backup saved to ${path}`); });
  const restore = async (): Promise<void> => {
    if (!(await confirmDialog('Restore a backup?', 'Your presentations, scenes, graphics, favourites, history and settings are replaced by those in the backup. The current data is kept as application.before-restore.db.', 'Choose backup'))) return;
    await attempt(async () => {
      if (!unwrap(await window.studio.database.restore())) return;
      await loadApp(); await loadBible(); await loadPresentations(); await loadProduction();
      notify('Backup restored');
    });
  };
  const [moving, setMoving] = useState(false);
  const move = (which: 'database' | 'recordings', reset = false): Promise<unknown> => attempt(async () => {
    setMoving(true);
    try {
      const folder = unwrap(await (reset ? window.studio.system.resetLocation(which) : window.studio.system.changeLocation(which)));
      if (!folder) return;
      await loadApp();
      setStatus(await call('status.get'));
      notify(which === 'database' ? 'The databases are now in the new folder. The old copies were left where they were.' : 'New recordings go to the new folder.');
    } finally { setMoving(false); }
  });
  const buttons = (which: 'database' | 'recordings') => <div className="mt-2 flex gap-2"><Button disabled={moving} onClick={() => void move(which)}>Change folder</Button><Button disabled={moving} onClick={() => void move(which, true)}>Use the standard folder</Button><Button tone="quiet" onClick={() => void window.studio.system.reveal(which)}>Open folder</Button></div>;
  return <>
    <Row label="Bible database" hint={size(status?.bible.sizeBytes)}><p className="select-text break-all">{status?.bible.path}</p></Row>
    <Row label="Application database" hint={size(status?.application.sizeBytes)}><p className="select-text break-all">{status?.application.path}</p>{buttons('database')}</Row>
    <Row label="Recordings"><p className="select-text break-all">{info?.recordingsPath}</p>{buttons('recordings')}</Row>
    <Row label="Application data"><p className="select-text break-all">{info?.dataPath}</p><Button className="mt-2" onClick={() => void window.studio.system.reveal('data')}>Open folder</Button></Row>
    <Row label="Backup" hint="Presentations, scenes, graphics, themes, favourites, history and settings. Media files and recordings are not included, so copy those folders yourself."><div className="flex gap-2"><Button onClick={() => void backup()}>Back up</Button><Button onClick={() => void restore()}>Restore</Button></div></Row>
  </>;
}

function About() {
  const info = useApp((s) => s.info);
  return <>
    <Row label="Production Studio">Version {info?.version}</Row>
    <Row label="Runtime">Electron {info?.electron}, Chromium {info?.chrome}, Node.js {info?.node}</Row>
    <Row label="Windows">{info?.platform}</Row>
    <Row label="Fonts">Inter, Archivo, Source Serif 4 and EB Garamond, under the SIL Open Font License.</Row>
  </>;
}

const SECTIONS = [
  ['appearance', 'Appearance', Appearance], ['scripture', 'Scripture', Scripture], ['projection', 'Scripture size', Projection], ['bible', 'Bible animation', BibleSettings], ['themes', 'Themes', ThemeEditor], ['output', 'Output', Output],
  ['shortcuts', 'Keyboard shortcuts', Shortcuts], ['data', 'Data and backup', Data], ['about', 'About', About],
] as const;

export function SettingsView() {
  const current = useUi((s) => s.settingsSection);
  const [, title, Section] = SECTIONS.find(([id]) => id === current) ?? SECTIONS[0];
  return (
    <div className="flex h-full">
      <nav aria-label="Settings" className="w-48 shrink-0 border-r border-line bg-panel py-2">
        {SECTIONS.map(([id, label]) => <button key={id} type="button" aria-current={id === current ? 'true' : undefined} onClick={() => useUi.setState({ settingsSection: id })} className={`flex h-8 w-full items-center px-4 text-left ${id === current ? 'bg-accent-wash font-medium text-accent' : 'text-ink-soft hover:bg-raised hover:text-ink'}`}>{label}</button>)}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto px-6 py-4"><div className="max-w-4xl"><h1 className="pb-2 text-[15px] font-semibold">{title}</h1><Section /></div></div>
    </div>
  );
}
