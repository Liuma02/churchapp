import { MAX_ZOOM, PICTURE_ASPECT as WIDE, WHOLE_PICTURE, cameraBox, camerasInScene, type Camera, type CameraView } from '@studio/shared';
import { Minus, PersonStanding, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { create } from 'zustand';
import { Button, IconButton, PanelHeader } from '../../components/controls';
import { useCamera, useVideoAspect } from '../../components/stage/SceneView';
import { settle, shownArea, spread, viewOf, type Area, type Spread } from '../../media/framing';
import { updateSettings, useApp } from '../../stores/app';
import { moveCamera, produce, useProduction } from '../../stores/production';

/** The camera waiting for the operator to click the person to follow. */
const usePicking = create<{ cameraId: number | null }>()(() => ({ cameraId: null }));
const pick = (cameraId: number | null): void => { usePicking.setState({ cameraId }); void produce({ type: 'PREPARE_FOLLOWING', cameraId }); };

const STEP = 1.25;
/** Clicking a spot goes at least this close. */
const CLICK_ZOOM = 2;
const DRAG_PX = 6;
const SLIDE_MS = 150;
const SPEEDS = [[0, 'At once'], [500, '0.5 s'], [1000, '1 s'], [2000, '2 s'], [4000, '4 s']] as const;

/** The view of a camera, and how its picture lies in the box it is shown in: on air first, then in preview. */
function useView(camera: Camera, aspect: number | null): { view: CameraView; size: Spread; ms: number; move: (view: CameraView) => void } {
  const view = useProduction((s) => s.state.cameraViews[camera.id]) ?? WHOLE_PICTURE;
  const ms = useApp((s) => s.settings.zoomMs);
  const library = useProduction((s) => s.library);
  const state = useProduction((s) => s.state);
  const box = cameraBox(library, state, camera.id);
  const size = spread(aspect ?? WIDE, box.aspect, box.fit);
  return { view: settle(view, size), size, ms, move: (next) => moveCamera(camera.id, settle(next, size)) };
}

/** Lies over the whole picture of a camera, in a box of 16 to 9. Click a spot or drag around an area to zoom to it. */
export function CameraTarget({ camera, aspect }: { camera: Camera; aspect: number }) {
  const { view, size, ms, move } = useView(camera, aspect);
  const [drawn, setDrawn] = useState<Area | null>(null);
  const picking = usePicking((s) => s.cameraId === camera.id);
  useEffect(() => () => { if (usePicking.getState().cameraId === camera.id) pick(null); }, [camera.id]);
  const follow = (at: { x: number; y: number }, zoom: number): void => { void produce({ type: 'FOLLOW', cameraId: camera.id, x: at.x, y: at.y, zoom }); pick(null); };
  // The picture may be mirrored, but places are kept as the camera sees them.
  const seen = (a: Area): Area => (camera.mirror ? { ...a, x: 1 - a.x - a.width } : a);
  const place = (a: Area) => ({ left: `${a.x * 100}%`, top: `${a.y * 100}%`, width: `${a.width * 100}%`, height: `${a.height * 100}%` });

  const down = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const [target, box, start] = [e.currentTarget, e.currentTarget.getBoundingClientRect(), { x: e.clientX, y: e.clientY }];
    const share = (at: { x: number; y: number }) => ({ x: Math.min(1, Math.max(0, (at.x - box.left) / box.width)), y: Math.min(1, Math.max(0, (at.y - box.top) / box.height)) });
    const from = share(start);
    let area: Area | null = null;
    target.setPointerCapture(e.pointerId);
    const stop = new AbortController();
    const { signal } = stop;
    target.addEventListener('pointermove', (m: globalThis.PointerEvent) => {
      if (!area && Math.hypot(m.clientX - start.x, m.clientY - start.y) < DRAG_PX) return;
      const to = share({ x: m.clientX, y: m.clientY });
      area = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
      setDrawn(area);
    }, { signal });
    target.addEventListener('pointerup', () => {
      const spot = { x: camera.mirror ? 1 - from.x : from.x, y: from.y };
      const near = Math.max(view.zoom, CLICK_ZOOM);
      if (area) { const around = viewOf(seen(area), size, ms); if (picking) follow(around, around.zoom); else move(around); }
      else if (picking) follow(spot, near);
      else move({ zoom: near, ...spot, ms });
    }, { signal });
    target.addEventListener('lostpointercapture', () => { stop.abort(); setDrawn(null); }, { signal });
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape' && picking) { e.stopPropagation(); pick(null); return; }
    const { width, height } = shownArea(view, size);
    const across = camera.mirror ? -width / 8 : width / 8;
    const next = ({
      ArrowLeft: { x: view.x - across }, ArrowRight: { x: view.x + across }, ArrowUp: { y: view.y - height / 8 }, ArrowDown: { y: view.y + height / 8 },
      '+': { zoom: view.zoom * STEP }, '=': { zoom: view.zoom * STEP }, '-': { zoom: view.zoom / STEP }, 0: WHOLE_PICTURE,
    } as Record<string, Partial<CameraView>>)[e.key];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    move({ ...view, ...next, ms });
  };
  const shown = seen(shownArea(view, size));
  const [width, height] = [Math.min(1, aspect / WIDE), Math.min(1, WIDE / aspect)];
  return (
    <div role="group" tabIndex={0} data-testid="camera-target" aria-label={`Zoom ${camera.name}. Click a spot or drag around an area. Arrow keys move, plus and minus zoom, 0 shows the whole picture.`} title={picking ? 'Click the person to follow' : 'Click a spot, or drag around an area, to zoom to it'}
      onPointerDown={down} onKeyDown={onKey} className="absolute cursor-crosshair touch-none overflow-hidden" style={place({ x: (1 - width) / 2, y: (1 - height) / 2, width, height })}>
      {(shown.width < 0.999 || shown.height < 0.999) && <div data-testid="camera-shown" className="pointer-events-none absolute border border-accent" style={{ ...place(shown), boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.5)' }} />}
      {picking && !drawn && <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/70 py-1 text-center text-white">Click the person to follow</div>}
      {drawn && <div className="pointer-events-none absolute border border-dashed border-white bg-white/15" style={place(drawn)} />}
    </div>
  );
}

export function ZoomControls({ camera, aspect }: { camera: Camera; aspect: number | null }) {
  const { view, ms, move } = useView(camera, aspect);
  const picking = usePicking((s) => s.cameraId === camera.id);
  const following = useProduction((s) => (s.state.following?.cameraId === camera.id ? s.state.following : null));
  // While following, the picture is on its way to this zoom, and the person stays in the middle.
  const steering = following && following.status !== 'error' ? following : null;
  const zoom = steering?.zoom ?? view.zoom;
  const zoomTo = (next: number, time: number): void => {
    const to = Math.min(MAX_ZOOM, Math.max(1, next));
    if (steering) void produce({ type: 'FOLLOW_ZOOM', zoom: to }); else move({ ...view, zoom: to, ms: time });
  };
  const whole = !following && view.zoom === 1 && view.x === 0.5 && view.y === 0.5;
  return (
    <div className="space-y-1.5 pt-1.5">
      <div className="flex items-center gap-1">
        <IconButton label="Zoom out" disabled={zoom <= 1} onClick={() => zoomTo(zoom / STEP, ms)}><Minus size={14} /></IconButton>
        <input type="range" aria-label="Zoom" aria-valuetext={`${zoom.toFixed(1)} times`} className="min-w-0 flex-1 accent-(--accent)" min={1} max={MAX_ZOOM} step={0.05} value={zoom} onChange={(e) => zoomTo(Number(e.target.value), SLIDE_MS)} />
        <IconButton label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom * STEP, ms)}><Plus size={14} /></IconButton>
        <span data-testid="zoom-value" className="w-9 text-right tabular-nums">{zoom.toFixed(1)}×</span>
      </div>
      <div className="flex items-center gap-2">
        <Button disabled={whole} onClick={() => move({ ...WHOLE_PICTURE, ms })}>Whole picture</Button>
        <label className="flex min-w-0 flex-1 items-center justify-end gap-2 text-ink-soft">Speed<select aria-label="Zoom speed" className="field" value={ms} onChange={(e) => void updateSettings({ zoomMs: Number(e.target.value) })}>{SPEEDS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
      </div>
      <Button className="w-full" aria-pressed={picking || steering !== null} onClick={() => { if (steering) void produce({ type: 'STOP_FOLLOWING' }); else pick(picking ? null : camera.id); }}><PersonStanding size={14} />{steering ? 'Stop following' : picking ? 'Cancel' : 'Follow a person'}</Button>
      {following && <p role="status" data-testid="follow-status" className={following.status === 'on' ? 'text-good' : following.status === 'finding' ? 'text-ink-soft' : 'text-live'}>{following.status === 'error' ? following.message : FOLLOW_STATUS[following.status]}</p>}
    </div>
  );
}
const FOLLOW_STATUS = { finding: 'Looking for the person', on: 'Following', lost: 'Lost sight of the person. The camera waits here. If they do not come back, stop and choose them again.' } as const;

function WholePicture({ camera }: { camera: Camera }) {
  const signal = useCamera(camera);
  const video = useRef<HTMLVideoElement>(null);
  const aspect = useVideoAspect(video);
  const stream = signal.status === 'opening' ? null : signal.stream;
  useEffect(() => { if (video.current && stream && video.current.srcObject !== stream) video.current.srcObject = stream; }, [stream]);
  return <>
    <div className="relative aspect-video overflow-hidden rounded-sm bg-black">
      <video ref={video} autoPlay muted playsInline className="size-full object-contain" style={{ transform: camera.mirror ? 'scaleX(-1)' : undefined }} />
      {signal.status === 'live' && aspect ? <CameraTarget camera={camera} aspect={aspect} /> : <div className="absolute inset-0 flex items-center justify-center p-3 text-center text-[#c9ccd1]">{signal.status === 'lost' ? signal.message : 'Opening'}</div>}
    </div>
    <ZoomControls camera={camera} aspect={aspect} />
  </>;
}

/** Follows the camera on air until the operator chooses one. */
export function CameraPanel() {
  const { library: { cameras, scenes }, state: { program, preview, following } } = useProduction();
  const [chosen, setChosen] = useState<number | null>(null);
  const inScene = (id: number | null): number[] => camerasInScene(scenes.find((s) => s.id === id));
  const live = inScene(program);
  const camera = [chosen, ...live, ...inScene(preview)].map((id) => cameras.find((c) => c.id === id)).find((c) => c) ?? cameras[0];
  if (!camera) return null;
  const onAir = live.includes(camera.id);
  return (
    <section aria-label="Camera" className="flex w-72 shrink-0 flex-col border-l border-line">
      <PanelHeader title="Camera">{onAir && <span className="pr-1.5 text-live">Live</span>}</PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {cameras.length > 1 && <select aria-label="Camera to control" className="field mb-1.5 w-full" value={camera.id} onChange={(e) => setChosen(Number(e.target.value))}>{cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
        <WholePicture key={camera.id} camera={camera} />
        {following?.cameraId !== camera.id && <p className="pt-1.5 text-ink-faint">Click a spot, or drag around an area, to zoom to it.</p>}
      </div>
    </section>
  );
}
