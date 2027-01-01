import { positionAt, type Scene } from '@studio/shared';
import { Circle, Pause, Play, Plus, RotateCcw, Square, Webcam } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Hint, IconButton, PanelHeader, Segmented } from '../../components/controls';
import { Meter } from '../../components/Meter';
import { RectEditor } from '../../components/RectEditor';
import { clock } from '../../components/stage/GraphicView';
import { ProgramStage } from '../../components/stage/ProgramStage';
import { SceneView } from '../../components/stage/SceneView';
import { shortcutFor } from '../../hooks/useShortcuts';
import { updateSettings, useApp } from '../../stores/app';
import { clearProgram, edit, isRunning, produce, take, toggleRecording, useProduction, useProgram } from '../../stores/production';
import { confirmDialog, promptDialog, useUi } from '../../stores/ui';
import { CameraPanel } from '../cameras/CameraControls';
import { SceneEditor, newLayer } from './SceneEditor';

export function useNow(active: boolean, everyMs = 500): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { if (!active) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(timer); }, [active, everyMs]);
  return now;
}

function Monitor({ title, note, live = false, children }: { title: string; note: string; live?: boolean; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 flex-1">
      <div className="flex h-7 items-center gap-2"><h2 className={`font-semibold ${live ? 'text-live' : 'text-ink-soft'}`}>{title}</h2><span className="truncate text-ink-faint">{note}</span></div>
      <div className={`relative aspect-video overflow-hidden rounded border bg-black ${live ? 'border-live' : 'border-line-strong'}`}>{children}</div>
    </section>
  );
}

function MediaControls({ scene }: { scene: Scene | null }) {
  const { library, state } = useProduction();
  const layers = (scene?.layers ?? []).flatMap((l) => { const item = l.kind === 'media' && l.visible ? library.media.find((m) => m.id === l.mediaId) : undefined; return item && l.kind === 'media' && item.kind !== 'image' ? [{ layer: l, item }] : []; });
  const now = useNow(layers.length > 0);
  if (layers.length === 0) return null;
  return (
    <section aria-label="Playing media" className="border-b border-line">
      <h2 className="heading px-3 pb-1 pt-2.5">Playing</h2>
      {layers.map(({ layer, item }) => {
        const transport = state.transports[item.id];
        const position = positionAt(transport, now, item.durationMs, layer.loop);
        return (
          <div key={layer.id} className="flex items-center gap-1 pb-1 pl-3 pr-1.5">
            <span className="min-w-0 flex-1 truncate">{item.name}</span>
            <span className="tabular-nums text-ink-faint">{clock(position)}{item.durationMs ? ` / ${clock(item.durationMs)}` : ''}</span>
            <IconButton label={`Start ${item.name} again`} onClick={() => void produce({ type: 'MEDIA', mediaId: item.id, action: 'restart' })}><RotateCcw size={14} /></IconButton>
            <IconButton label={transport?.playing ? `Pause ${item.name}` : `Play ${item.name}`} onClick={() => void produce({ type: 'MEDIA', mediaId: item.id, action: transport?.playing ? 'pause' : 'play' })}>{transport?.playing ? <Pause size={14} /> : <Play size={14} />}</IconButton>
          </div>
        );
      })}
    </section>
  );
}

function Outputs() {
  const state = useProduction((s) => s.state);
  const { recording, virtualCamera } = state;
  const now = useNow(recording.status === 'on');
  const cameraOn = virtualCamera.status === 'on' || virtualCamera.status === 'starting';
  const row = 'flex min-h-9 items-center gap-2 pl-3 pr-1.5';
  return (
    <section aria-label="Record and share" className="border-b border-line pb-1.5">
      <h2 className="heading px-3 pb-1 pt-2.5">Record and share</h2>
      <div className={row}><Circle size={11} className={recording.status === 'on' ? 'fill-live text-live' : 'text-ink-faint'} />
        <span data-testid="recording-status" className="min-w-0 flex-1 truncate tabular-nums">{recording.status === 'on' ? `Recording ${clock(now - recording.since)}, ${(state.recordedBytes / 1_048_576).toFixed(1)} MB` : recording.status === 'starting' ? 'Starting to record' : recording.status === 'stopping' ? 'Finishing the file' : recording.status === 'error' ? <span className="text-live" title={recording.message}>{recording.message}</span> : 'Not recording'}</span>
        <Button tone={isRunning(state) ? 'live' : 'default'} disabled={recording.status === 'starting' || recording.status === 'stopping'} onClick={toggleRecording}>{isRunning(state) ? <><Square size={12} />Stop</> : 'Record'}</Button>
      </div>
      <div className={row}><Webcam size={13} className={cameraOn ? 'text-live' : 'text-ink-faint'} />
        <span data-testid="virtual-camera-status" className="min-w-0 flex-1 truncate">{virtualCamera.status === 'on' ? 'Virtual camera on. Choose “OBS Virtual Camera” in Zoom or Teams.' : virtualCamera.status === 'starting' ? 'Starting the virtual camera' : virtualCamera.status === 'error' ? <span className="text-live" title={virtualCamera.message}>{virtualCamera.message}</span> : 'Virtual camera off'}</span>
        <Button disabled={virtualCamera.status === 'starting'} onClick={() => void produce({ type: cameraOn ? 'STOP_VIRTUAL_CAMERA' : 'START_VIRTUAL_CAMERA' })}>{cameraOn ? 'Turn off' : 'Turn on'}</Button>
      </div>
    </section>
  );
}

export function ProductionView() {
  const { library, state } = useProduction();
  const settings = useApp((s) => s.settings);
  const { go, openMenu } = useUi();
  const program = useProgram();
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Scene | null>(null);
  const saving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saved = library.scenes.find((s) => s.id === state.preview) ?? null;
  const preview = draft?.id === saved?.id ? (draft ?? saved) : saved;
  const onAir = library.scenes.find((s) => s.id === state.program) ?? null;

  // Dragging makes many small changes; they are saved together a moment later.
  const change = (scene: Scene): void => {
    setDraft(scene);
    clearTimeout(saving.current);
    saving.current = setTimeout(() => { if (scene.name.trim()) void edit('scenes.save', scene).then(() => setDraft((now) => (now === scene ? null : now))); }, 120);
  };
  const choose = (scene: Scene): void => { setSelected(null); void produce({ type: 'SET_PREVIEW', sceneId: scene.id }); };
  const create = async (name: string, layers: Scene['layers'] = [], thenEdit = true): Promise<void> => {
    const made = await edit('scenes.save', { id: null, name, layers });
    const scene = made?.scenes.at(-1);
    if (scene) { await produce({ type: 'SET_PREVIEW', sceneId: scene.id }); setSelected(scene.layers[0]?.id ?? null); setEditing(thenEdit); }
  };
  const menu = (scene: Scene) => [
    { label: 'Edit', run: () => { choose(scene); setEditing(true); } },
    { label: 'Rename', run: () => void promptDialog('Rename scene', 'Name', scene.name, 'Rename').then((name) => { if (name) void edit('scenes.save', { ...scene, name }); }) },
    { label: 'Duplicate', run: () => void create(`${scene.name} copy`, scene.layers) },
    'separator' as const,
    { label: 'Delete', danger: true, run: () => void confirmDialog(`Delete “${scene.name}”?`, scene.id === state.program ? 'This scene is live. The output returns to the plain background.' : 'The cameras and files in it are kept.', 'Delete').then((yes) => { if (yes) { setEditing(false); void edit('scenes.delete', { id: scene.id }); } }) },
  ];
  const layer = preview?.layers.find((l) => l.id === selected);
  const shortcut = (action: 'production.take' | 'production.cut'): string => shortcutFor(settings, action);

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-3 pb-3 pt-1">
        <div className="mx-auto flex w-full items-center gap-3" style={{ maxWidth: 'calc((100vh - 400px) * 3.6 + 120px)' }}>
          <Monitor title="Preview" note={preview?.name ?? 'Choose a scene below'}>
            {preview && <SceneView key={preview.id} scene={preview} cameras={library.cameras} views={state.cameraViews} media={library.media} labels />}
            {editing && preview && layer && <RectEditor label="Layer" rect={layer.rect} onChange={(rect) => change({ ...preview, layers: preview.layers.map((l) => (l.id === layer.id ? { ...l, rect } : l)) })} />}
          </Monitor>
          <div className="flex w-24 shrink-0 flex-col gap-1.5">
            <Button tone="live" className="!h-10" title={shortcut('production.cut')} disabled={!saved || saved.id === state.program} onClick={() => take('cut')}>Cut</Button>
            <Button tone="live" className="!h-10" title={shortcut('production.take')} disabled={!saved || saved.id === state.program} onClick={() => take('fade')}>Fade</Button>
            <select aria-label="Length of the fade" className="field w-full" value={settings.fadeMs} onChange={(e) => void updateSettings({ fadeMs: Number(e.target.value) })}>{[300, 600, 1000, 2000, 3000, ...([300, 600, 1000, 2000, 3000].includes(settings.fadeMs) ? [] : [settings.fadeMs])].map((ms) => <option key={ms} value={ms}>{ms / 1000} s</option>)}</select>
            <Button disabled={!onAir} onClick={clearProgram}>Clear scene</Button>
          </div>
          <Monitor title="Program" live={onAir !== null} note={onAir?.name ?? 'Plain background'}>{program && <ProgramStage frame={program} labels />}</Monitor>
        </div>
      </div>
      {editing && preview ? <SceneEditor scene={preview} live={preview.id === state.program} selected={selected} onSelect={setSelected} onChange={change} onClose={() => { setEditing(false); setSelected(null); }} /> : (
        <div className="flex min-h-0 flex-1">
          <section aria-label="Scenes" className="flex min-w-0 flex-1 flex-col">
            <PanelHeader title="Scenes">
              {preview && <Button tone="quiet" onClick={() => setEditing(true)}>Edit scene</Button>}
              <Button tone="quiet" onClick={() => void promptDialog('New scene', 'Name', `Scene ${library.scenes.length + 1}`, 'Create').then((name) => { if (name) void create(name); })}><Plus size={14} />New scene</Button>
            </PanelHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {library.scenes.length === 0 ? (
                <div className="text-ink-soft"><p>A scene is a picture made of cameras, images and video. Put one in preview, then cut or fade to it.</p>
                  {library.cameras.length > 0 ? <div className="mt-3 flex flex-wrap gap-2">{library.cameras.map((c) => <Button key={c.id} onClick={() => void create(c.name, [newLayer('camera', { cameraId: c.id, fit: 'cover' })], false)}>Make a scene from {c.name}</Button>)}</div> : <Button className="mt-3" onClick={() => go('cameras')}>Add a camera first</Button>}
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
                  {library.scenes.map((scene) => {
                    const [air, next] = [scene.id === state.program, scene.id === state.preview];
                    return (
                      <button key={scene.id} type="button" aria-pressed={next} title="Click to preview. Double-click to fade to it." onClick={() => choose(scene)} onDoubleClick={() => take('fade')} onContextMenu={(e) => openMenu(e, menu(scene))}
                        className={`h-14 rounded border px-2.5 text-left ${air ? 'border-live bg-live-wash' : next ? 'border-accent bg-accent-wash' : 'border-line-strong bg-raised hover:bg-hover'}`}>
                        <span className="block truncate font-medium">{scene.name}</span><span className={air ? 'text-live' : next ? 'text-accent' : 'text-ink-faint'}>{air ? 'Live' : next ? 'Preview' : `${scene.layers.length} ${scene.layers.length === 1 ? 'layer' : 'layers'}`}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
          {library.cameras.length > 0 && <CameraPanel />}
          <aside aria-label="Programme controls" className="w-80 shrink-0 overflow-y-auto border-l border-line bg-panel">
            <Outputs />
            <MediaControls scene={onAir} />
            <section aria-label="Scripture over video" className="border-b border-line px-3 pb-2.5">
              <h2 className="heading pb-1.5 pt-2.5">Scripture over video</h2>
              <Segmented label="Scripture over video" value={state.scriptureStyle} options={[['full', 'Full screen'], ['lower', 'Over the picture'], ['bible', 'With Bible']]} onChange={(style) => void produce({ type: 'SET_SCRIPTURE_STYLE', style })} />
              {state.scriptureStyle === 'bible' && <div className="flex items-start gap-2 pt-2"><p className="min-w-0 flex-1 text-ink-faint">{onAir ? settings.bibleReveal.keepOpen ? 'The Bible stays open until you clear the scripture.' : `The Bible closes after ${settings.bibleReveal.holdSeconds} seconds.` : 'Put a scene on air first. Without one, scripture fills the screen.'}</p><Button tone="quiet" className="!h-6" onClick={() => go('settings', 'bible')}>Adjust</Button></div>}
            </section>
            <section aria-label="Graphics" className="border-b border-line pb-1.5">
              <div className="flex items-center pr-1.5"><h2 className="heading flex-1 px-3 pb-1 pt-2.5">Graphics</h2><Button tone="quiet" className="!h-6" onClick={() => go('graphics')}>Edit</Button></div>
              {library.graphics.length === 0 ? <Hint>Lower thirds, titles and countdowns you make appear here.</Hint> : library.graphics.map((g) => {
                const live = state.liveGraphics.some((x) => x.id === g.id);
                return <div key={g.id} className="flex items-center gap-2 py-0.5 pl-3 pr-1.5"><span className={`min-w-0 flex-1 truncate ${live ? 'text-live' : ''}`}>{g.name}</span><Button tone={live ? 'live' : 'default'} className="!h-6" aria-label={`${live ? 'Hide' : 'Show'} ${g.name}`} onClick={() => void produce({ type: 'SET_GRAPHIC', graphicId: g.id, live: !live })}>{live ? 'Hide' : 'Show'}</Button></div>;
              })}
            </section>
            <section aria-label="Sound" className="pb-3">
              <div className="flex items-center pr-1.5"><h2 className="heading flex-1 px-3 pb-1 pt-2.5">Sound</h2><Button tone="quiet" className="!h-6" onClick={() => go('audio')}>Mixer</Button></div>
              <div className="px-3 pt-1"><Meter channel="master" label="Master level" /></div>
              <p className="px-3 pt-1 text-ink-faint">Shows the level while recording or while the mixer is open.</p>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
