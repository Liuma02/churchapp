import { WHOLE_PICTURE, type Camera, type CameraView, type Layer, type MediaItem, type Scene, type Transport } from '@studio/shared';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { watchCamera, type CameraSignal } from '../../media/cameras';
import { PICTURE, follow } from '../../media/follow';
import { aspectOf, spread, transformFor } from '../../media/framing';
import { mediaUrl } from './MediaContext';

const SYNC_MS = 200;

export function useCamera(camera: Camera | null): CameraSignal {
  const [signal, setSignal] = useState<CameraSignal>({ status: 'opening' });
  const key = camera && [camera.deviceId, camera.deviceLabel, camera.size, camera.frameRate].join('|');
  useEffect(() => (camera ? watchCamera(camera, setSignal) : undefined), [key]);
  return signal;
}

/** The shape of the picture a video is showing. Null until it is known. A phone changes it when it is turned. */
export function useVideoAspect(video: RefObject<HTMLVideoElement | null>): number | null {
  const [aspect, setAspect] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = video.current;
    if (!element) return;
    const read = (): void => { if (element.videoWidth && element.videoHeight) setAspect(aspectOf(element.videoWidth, element.videoHeight)); };
    read();
    element.addEventListener('loadedmetadata', read);
    element.addEventListener('resize', read);
    return () => { element.removeEventListener('loadedmetadata', read); element.removeEventListener('resize', read); };
  }, [video]);
  return aspect;
}
function useBoxAspect(video: RefObject<HTMLVideoElement | null>): number | null {
  const [aspect, setAspect] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = video.current?.parentElement;
    if (!box) return;
    const read = (): void => { if (box.clientWidth && box.clientHeight) setAspect(aspectOf(box.clientWidth, box.clientHeight)); };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(box);
    return () => observer.disconnect();
  }, [video]);
  return aspect;
}

/** Zoom is done here and not in the camera, so it works the same for every phone and webcam. */
function useZoom(video: RefObject<HTMLVideoElement | null>, fit: 'cover' | 'contain', view: CameraView, mirror: boolean): CSSProperties {
  const [picture, box] = [useVideoAspect(video), useBoxAspect(video)];
  // A camera that appears already zoomed must not be seen travelling there. Only later changes are moves.
  const first = useRef<CameraView | null>(null);
  if (!picture || !box) return { width: '100%', height: '100%', objectFit: fit, transform: mirror ? 'scaleX(-1)' : undefined };
  first.current ??= view;
  const size = spread(picture, box, fit);
  return {
    position: 'absolute', width: `${size.x * 100}%`, height: `${size.y * 100}%`, left: `${(1 - size.x) * 50}%`, top: `${(1 - size.y) * 50}%`, maxWidth: 'none', objectFit: 'fill',
    transform: transformFor(view, size, mirror), transition: view !== first.current && view.ms ? `transform ${view.ms}ms ${view.steady ? 'linear' : 'ease-in-out'}` : 'none',
  };
}

export function CameraPicture({ camera, view = WHOLE_PICTURE, fit = 'cover', labels = false, onReady }: { camera: Camera | null; view?: CameraView | undefined; fit?: 'cover' | 'contain'; labels?: boolean; onReady?: () => void }) {
  const signal = useCamera(camera);
  const video = useRef<HTMLVideoElement>(null);
  const style = useZoom(video, fit, view, camera?.mirror ?? false);
  const stream = signal.status === 'opening' ? null : signal.stream;
  useEffect(() => { if (video.current && video.current.srcObject !== stream && stream) video.current.srcObject = stream; }, [stream]);
  useEffect(() => { if (!camera || signal.status === 'lost') onReady?.(); }, [camera, signal.status, onReady]);
  return (
    <>
      {/* A lost phone keeps its last picture, which is better on a big screen than sudden black. */}
      <video ref={video} data-testid="camera-picture" data-status={signal.status} autoPlay muted playsInline onLoadedData={onReady} style={{ display: 'block', ...style }} />
      {labels && (signal.status !== 'live' || !camera) && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8, textAlign: 'center', fontSize: 12, color: '#c9ccd1', background: signal.status === 'lost' && signal.stream ? '#000a' : '#0b0c0d' }}>
          {!camera ? 'This camera was removed' : signal.status === 'opening' ? `Opening ${camera.name}` : signal.status === 'lost' ? `${camera.name}: ${signal.message}` : ''}
        </div>
      )}
    </>
  );
}

function MediaPicture({ item, transport, loop, fit, labels, onReady }: { item: MediaItem | null; transport: Transport | undefined; loop: boolean; fit: 'cover' | 'contain'; labels: boolean; onReady: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const kind = item?.kind;
  useEffect(() => { if (!item || kind === 'audio') onReady(); }, [item, kind, onReady]);
  useEffect(() => {
    if (kind !== 'video') return;
    // Every window follows the same clock, so the output, the recording and the monitors stay together.
    // Without a transport it is a still picture in the editor, or a scene that is fading away.
    const sync = (): void => { if (video.current && transport) follow(video.current, transport, loop, PICTURE); };
    sync();
    const element = video.current;
    element?.addEventListener('loadedmetadata', sync);
    const timer = setInterval(sync, SYNC_MS);
    return () => { clearInterval(timer); element?.removeEventListener('loadedmetadata', sync); };
  }, [kind, transport, loop]);
  if (!item || kind === 'audio') return labels && !item ? <div style={{ fontSize: 12, color: '#c9ccd1', padding: 8 }}>This file was removed</div> : null;
  const style: CSSProperties = { width: '100%', height: '100%', objectFit: fit, display: 'block' };
  return kind === 'image'
    ? <img src={mediaUrl(item.id)} alt="" draggable={false} onLoad={onReady} onError={onReady} style={style} />
    : <video ref={video} src={mediaUrl(item.id)} data-testid="media-picture" muted playsInline preload="auto" onLoadedData={onReady} onError={onReady} style={style} />;
}

const place = (l: Layer): CSSProperties => ({ position: 'absolute', left: `${l.rect.x}%`, top: `${l.rect.y}%`, width: `${l.rect.width}%`, height: `${l.rect.height}%`, opacity: l.opacity, overflow: 'hidden' });

interface SceneProps { scene: Scene; cameras: readonly Camera[]; views?: Record<number, CameraView>; media: readonly MediaItem[]; transports?: Record<number, Transport>; labels?: boolean; onReady?: () => void }

/** Draws a scene's layers, first at the back. Calls `onReady` once every layer has something to show. */
export const SceneView = memo(function SceneView({ scene, cameras, views = {}, media, transports = {}, labels = false, onReady }: SceneProps) {
  const visible = scene.layers.filter((l) => l.visible);
  const done = useRef(new Set<string>());
  const announced = useRef(false);
  const check = useCallback((id?: string) => {
    if (id) done.current.add(id);
    if (announced.current || visible.some((l) => l.kind !== 'colour' && !done.current.has(l.id))) return;
    announced.current = true;
    onReady?.();
  }, [visible, onReady]);
  useEffect(() => { check(); });
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#000', overflow: 'hidden' }}>
      {visible.map((layer) => (
        <div key={layer.id} style={layer.kind === 'colour' ? { ...place(layer), background: layer.colour } : place(layer)}>
          {layer.kind === 'camera' && <CameraPicture camera={cameras.find((c) => c.id === layer.cameraId) ?? null} view={views[layer.cameraId]} fit={layer.fit} labels={labels} onReady={() => check(layer.id)} />}
          {layer.kind === 'media' && <MediaPicture item={media.find((m) => m.id === layer.mediaId) ?? null} transport={transports[layer.mediaId]} loop={layer.loop} fit={layer.fit} labels={labels} onReady={() => check(layer.id)} />}
        </div>
      ))}
    </div>
  );
});
