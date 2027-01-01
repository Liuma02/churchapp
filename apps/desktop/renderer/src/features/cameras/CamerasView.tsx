import { phoneIdOf, type Camera, type PhonesState } from '@studio/shared';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Empty, Hint, PanelHeader } from '../../components/controls';
import { Check, Choice, Field } from '../../components/fields';
import { useCamera, useVideoAspect } from '../../components/stage/SceneView';
import { updateSettings, useApp } from '../../stores/app';
import { edit, phoneCommand, useProduction } from '../../stores/production';
import { CameraTarget, ZoomControls } from './CameraControls';
import { confirmDialog, useUi } from '../../stores/ui';

const PLATFORMS = { android: 'Android', iphone: 'iPhone or iPad', other: 'Other' } as const;
const QUALITY = { good: 'Good', fair: 'Fair', poor: 'Poor' } as const;
const PHONE_SOUND = { on: 'On', off: 'Off on the phone', blocked: 'Not allowed on the phone' } as const;
const PHONE_STATUS = { offline: 'Not connected', connecting: 'Connecting', connected: 'Connected', reconnecting: 'Reconnecting' } as const;
interface Measured { width: number; height: number; frameRate: number; latencyMs: number | null }

function Picture({ camera, onMeasured }: { camera: Camera; onMeasured: (m: Measured | null, status: string, problem: string | null) => void }) {
  const signal = useCamera(camera);
  const video = useRef<HTMLVideoElement>(null);
  const aspect = useVideoAspect(video);
  const stream = signal.status === 'opening' ? null : signal.stream;
  useEffect(() => { if (video.current && stream && video.current.srcObject !== stream) video.current.srcObject = stream; }, [stream]);
  useEffect(() => {
    const element = video.current;
    if (!element || signal.status !== 'live') { onMeasured(null, signal.status === 'opening' ? 'Opening' : 'Not connected', signal.status === 'lost' ? signal.message : null); return; }
    let frames = 0;
    const delays: number[] = [];
    let handle = 0;
    const each = (now: number, frame: VideoFrameCallbackMetadata): void => {
      frames += 1;
      if (frame.captureTime !== undefined) delays.push(now - frame.captureTime);
      handle = element.requestVideoFrameCallback(each);
    };
    handle = element.requestVideoFrameCallback(each);
    onMeasured(null, 'Connected', null);
    let last = performance.now();
    const timer = setInterval(() => {
      const seconds = (performance.now() - last) / 1000;
      last = performance.now();
      onMeasured({ width: element.videoWidth, height: element.videoHeight, frameRate: Math.round(frames / seconds), latencyMs: delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) : null }, 'Connected', null);
      frames = 0;
      delays.length = 0;
    }, 1000);
    return () => { clearInterval(timer); element.cancelVideoFrameCallback(handle); };
  }, [signal, onMeasured]);
  return <>
    <div className="relative aspect-video overflow-hidden rounded-sm bg-black">
      <video ref={video} autoPlay muted playsInline className="size-full object-contain" style={{ transform: camera.mirror ? 'scaleX(-1)' : undefined }} />
      {signal.status !== 'live' && <div className="absolute inset-0 flex items-center justify-center p-3 text-center text-[#c9ccd1]">{signal.status === 'opening' ? 'Opening' : phoneIdOf(camera.deviceId) !== null ? 'Waiting for the phone' : signal.message}</div>}
      {signal.status === 'live' && aspect && <CameraTarget camera={camera} aspect={aspect} />}
    </div>
    <ZoomControls camera={camera} aspect={aspect} />
  </>;
}

function CameraCard({ camera, phone }: { camera: Camera; phone: PhonesState['phones'][number] | undefined }) {
  const [local, setLocal] = useState<{ measured: Measured | null; status: string; problem: string | null }>({ measured: null, status: 'Opening', problem: null });
  const report = useMemo(() => (measured: Measured | null, status: string, problem: string | null) => setLocal({ measured, status, problem }), []);
  const isPhone = phoneIdOf(camera.deviceId) !== null;
  const sound = useProduction((s) => (isPhone ? s.library.audio.find((a) => a.deviceId === camera.deviceId) : undefined));
  const [syncMs, setSyncMs] = useState(sound?.syncMs ?? 0);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const moveSync = (ms: number): void => { setSyncMs(ms); clearTimeout(syncTimer.current); syncTimer.current = setTimeout(() => { if (sound) { const { kind: _, ...rest } = sound; void edit('audio.save', { ...rest, syncMs: ms }); } }, 150); };
  const [name, setName] = useState(camera.name);
  const save = (patch: Partial<Camera>): void => void edit('cameras.save', { ...camera, ...patch });
  const m = local.measured;
  const live = isPhone ? phone?.status === 'connected' : local.status === 'Connected';
  const shown = isPhone && phone ? { width: phone.width, height: phone.height, frameRate: phone.frameRate, latencyMs: phone.latencyMs } : m;
  const quality = isPhone ? (phone?.quality ?? null) : !live || !m ? null : m.frameRate < camera.frameRate * 0.5 ? 'poor' : m.frameRate < camera.frameRate * 0.8 ? 'fair' : 'good';
  const status = isPhone ? PHONE_STATUS[phone?.status ?? 'offline'] : local.status;
  const facts: Array<[string, string]> = [
    ['Platform', isPhone ? PLATFORMS[phone?.platform ?? 'other'] + (phone?.app ? (phone.app === 'native' ? ', app' : ', browser') : '') : 'Windows'],
    ['Connection', isPhone ? (phone?.connection === 'usb' ? 'USB cable' : phone?.connection === 'wifi' ? 'Wi-Fi (WebRTC)' : 'None') : /\([0-9a-f]{4}:[0-9a-f]{4}\)/i.test(camera.deviceLabel) ? 'USB or built in' : 'Windows camera'],
    ['Status', status],
    ['Picture', live && shown?.width ? `${shown.width} × ${shown.height}` : 'No picture'],
    ['Frame rate', live && shown ? `${shown.frameRate} per second` : 'No picture'],
    ['Latency', live && shown?.latencyMs != null ? `About ${shown.latencyMs} ms` : 'Not measured'],
    ...(isPhone ? [['Sound', live && phone?.sound ? PHONE_SOUND[phone.sound] + (phone.heldMs === null ? '' : `, held ${phone.heldMs} ms to match`) : 'No sound'] as [string, string]] : []),
    ['Signal', quality ? QUALITY[quality] + (isPhone && phone?.lossPercent ? `, ${phone.lossPercent}% lost` : '') : 'No signal'],
  ];
  const remove = async (): Promise<void> => {
    if (!(await confirmDialog(`Remove “${camera.name}”?`, isPhone ? 'The phone is unpaired and must scan a new code to connect again. Scenes lose this camera.' : 'Scenes lose this camera. You can add it again.', 'Remove'))) return;
    if (isPhone) await phoneCommand({ type: 'FORGET', phoneId: phoneIdOf(camera.deviceId)! }); else await edit('cameras.delete', { id: camera.id });
  };
  return (
    <article aria-label={camera.name} data-testid="camera-card" className="rounded border border-line bg-panel p-2.5">
      <Picture camera={camera} onMeasured={report} />
      <input aria-label="Camera name" className="field mt-2.5 w-full font-medium" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== camera.name) save({ name: name.trim() }); else setName(camera.name); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-faint">{k}</dt><dd className={`truncate tabular-nums ${k === 'Status' ? (live ? 'text-good' : status === 'Not connected' ? 'text-ink-soft' : 'text-accent') : k === 'Signal' && quality === 'poor' ? 'text-live' : ''}`}>{v}</dd></div>)}</dl>
      {(isPhone ? phone?.problem : local.problem) && <p role="alert" className="mb-2 text-live">{isPhone ? phone?.problem : local.problem}</p>}
      <div className="space-y-1.5 border-t border-line pt-2">
        {isPhone && (phone?.cameras.length ?? 0) > 0 && <Choice label="Lens" value={phone!.cameraId ?? ''} options={phone!.cameras.map((c) => [c.id, c.label] as const)} onChange={(cameraId) => void phoneCommand({ type: 'SELECT_CAMERA', phoneId: phone!.id, cameraId })} />}
        <Choice label="Resolution" value={camera.size} options={[['640x480', '640 × 480'], ['1280x720', '1280 × 720'], ['1920x1080', '1920 × 1080']]} onChange={(size) => save({ size })} />
        <Choice label="Frame rate" value={String(camera.frameRate) as '25' | '30' | '60'} options={[['25', '25'], ['30', '30'], ['60', '60']]} onChange={(rate) => save({ frameRate: Number(rate) as Camera['frameRate'] })} />
        {sound && <Field label="Sound timing"><span className="flex min-w-0 flex-1 items-center gap-2" title="If lips move before the words, move this left. If the words come first, move it right. Double-click for 0."><input type="range" aria-label="Sound timing" aria-valuetext={`${syncMs} ms`} className="min-w-0 flex-1 accent-(--accent)" min={-300} max={300} step={10} value={syncMs} onChange={(e) => moveSync(Number(e.target.value))} onDoubleClick={() => moveSync(0)} /><span className="w-14 text-right tabular-nums">{syncMs > 0 ? '+' : ''}{syncMs} ms</span></span></Field>}
        <Check label="Mirror" text="Flip left to right" checked={camera.mirror} onChange={(mirror) => save({ mirror })} />
      </div>
      <div className="mt-2 flex justify-end"><Button tone="quiet" onClick={() => void remove()}>Remove</Button></div>
    </article>
  );
}

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    let d = '';
    for (let y = 0; y < count; y += 1) for (let x = 0; x < count; x += 1) if (code.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: count + 8, path: d };
  }, [text]);
  return <svg role="img" aria-label="Pairing code" data-testid="pairing-code" data-url={text} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="w-full rounded bg-white"><path d={path} fill="#000" /></svg>;
}

function Phones({ phones }: { phones: PhonesState }) {
  const enabled = useApp((s) => s.settings.phonesEnabled);
  const { service, pairing } = phones;
  const [minutes, setMinutes] = useState(0);
  useEffect(() => { if (!pairing) return; const tick = (): void => setMinutes(Math.max(0, Math.ceil((pairing.expiresAt - Date.now()) / 60_000))); tick(); const timer = setInterval(tick, 5000); return () => clearInterval(timer); }, [pairing]);
  return (
    <div className="space-y-3 p-3">
      <Check label="Phone cameras" text={service.status === 'on' ? 'On' : service.status === 'starting' ? 'Starting' : 'Off'} checked={enabled} onChange={(phonesEnabled) => void updateSettings({ phonesEnabled })} />
      {service.status === 'error' && <div role="alert"><p className="text-live">{service.message}</p><Button className="mt-2" onClick={() => void updateSettings({ phonesEnabled: false }).then(() => updateSettings({ phonesEnabled: true }))}>Try again</Button></div>}
      {!enabled && <p className="text-ink-faint">Use an iPhone or Android phone as a camera and microphone over your own Wi-Fi. While this is on, this computer accepts paired phones on the local network. If Windows asks, choose Allow. If your Wi-Fi is set to Public in Windows, allow public networks too.</p>}
      {service.status === 'on' && <>
        {pairing ? <>
          <QrCode text={pairing.url} />
          <ol className="list-decimal space-y-1 pl-4 text-ink-soft">
            <li>Join the phone to the same network as this computer.</li>
            <li>Point the phone’s camera at the code and open the link.</li>
            <li>The phone warns that the connection is not private, because the certificate was made on this computer. On iPhone tap Show Details, then visit this website. On Android tap Advanced, then Proceed.</li>
            <li>Tap Start camera and allow the camera and the microphone.</li>
          </ol>
          <p className="text-ink-faint">The code works once, for {minutes} more {minutes === 1 ? 'minute' : 'minutes'}.</p>
          <Button onClick={() => void phoneCommand({ type: 'STOP_PAIRING' })}>Cancel</Button>
        </> : <Button tone="accent" disabled={!phones.address} onClick={() => void phoneCommand({ type: 'START_PAIRING' })}>Pair a phone</Button>}
        {!phones.address && <p role="alert" className="text-live">This computer is not on a network. Connect it to Wi-Fi, or use a USB cable with an Android phone.</p>}
        {phones.addresses.length > 1 && <Field label="Network"><select aria-label="Network" className="field min-w-0 flex-1" value={phones.address ?? ''} onChange={(e) => void phoneCommand({ type: 'SET_ADDRESS', address: e.target.value })}>{phones.addresses.map((a) => <option key={a.address} value={a.address}>{a.label} ({a.address})</option>)}</select></Field>}
        <section aria-label="USB cable" className="border-t border-line pt-3">
          <h3 className="heading">Android over USB</h3>
          <p className="my-1.5 text-ink-faint">Turn on USB debugging on the phone and connect the cable. iPhone uses Wi-Fi.</p>
          <Button disabled={!phones.usb.available} onClick={() => void phoneCommand({ type: 'CONNECT_USB' })}>Connect by USB</Button>
          <p role="status" className="mt-1.5 text-ink-soft">{phones.usb.available ? phones.usb.message : 'This needs the Android platform tools (adb), which are not installed on this computer.'}</p>
        </section>
      </>}
    </div>
  );
}

export function CamerasView() {
  const cameras = useProduction((s) => s.library.cameras);
  const phones = useProduction((s) => s.phones);
  const openMenu = useUi((s) => s.openMenu);
  const add = (d: MediaDeviceInfo): void => void edit('cameras.save', { id: null, name: d.label.replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '') || 'Camera', deviceId: d.deviceId, deviceLabel: d.label, size: '1280x720', frameRate: 30, mirror: false });
  // The list is read when it is asked for, so it is never out of date.
  const choose = async (at: { clientX: number; clientY: number }): Promise<void> => {
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    const free = devices.filter((d) => !cameras.some((c) => c.deviceId === d.deviceId));
    openMenu({ ...at, preventDefault: () => undefined }, free.length ? free.map((d) => ({ label: d.label || 'Camera', run: () => add(d) })) : [{ label: devices.length ? 'Every connected camera is added' : 'No cameras are connected', disabled: true, run: () => undefined }]);
  };
  const addButton = <Button tone="accent" onClick={(e) => void choose({ clientX: e.clientX, clientY: e.clientY })}>Add camera</Button>;
  return (
    <div className="flex h-full">
      <section aria-label="Cameras" className="flex min-w-0 flex-1 flex-col">
        <PanelHeader title="Cameras">{cameras.length > 0 && addButton}</PanelHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {cameras.length === 0 ? <Empty title="No cameras yet" action={addButton}>Add a camera connected to this computer, or pair a phone on the right.</Empty>
            : <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">{cameras.map((c) => <CameraCard key={`${c.id}-${c.name}`} camera={c} phone={phones?.phones.find((p) => p.id === phoneIdOf(c.deviceId))} />)}</div>}
        </div>
      </section>
      <aside aria-label="Phones" className="flex w-80 shrink-0 flex-col border-l border-line bg-panel"><PanelHeader title="Phones" /><div className="min-h-0 flex-1 overflow-y-auto">{phones ? <Phones phones={phones} /> : <Hint>Loading</Hint>}</div></aside>
    </div>
  );
}
