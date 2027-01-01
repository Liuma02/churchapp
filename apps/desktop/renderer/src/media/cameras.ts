import { phoneIdOf, type Camera } from '@studio/shared';
import { openPhone } from './phoneFeed';

export type CameraSignal = { status: 'opening' } | { status: 'live'; stream: MediaStream } | { status: 'lost'; message: string; stream: MediaStream | null };
const KEEP_OPEN_MS = 3000;
const RETRY_MS = 2000;

const messageFor = (error: unknown): string => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'Windows is blocking the camera. Allow desktop apps to use it in Windows Settings, Privacy and security, Camera.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'Another program is using this camera.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Not connected';
  return error instanceof Error ? error.message : String(error);
};

/** Windows can give a device a new id when it moves to another USB port, so its name is tried as well. */
export async function findDevice(kind: MediaDeviceKind, deviceId: string, label: string): Promise<MediaDeviceInfo | null> {
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind);
  return all.find((d) => d.deviceId === deviceId) ?? all.find((d) => label !== '' && d.label === label) ?? null;
}

/** One open camera, shared by everything in this window that shows it. */
class OpenCamera {
  signal: CameraSignal = { status: 'opening' };
  readonly listeners = new Set<(signal: CameraSignal) => void>();
  private stream: MediaStream | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private phone: ReturnType<typeof openPhone> | null = null;

  constructor(private readonly camera: Camera) {
    if (phoneIdOf(camera.deviceId) !== null) this.watchPhone(phoneIdOf(camera.deviceId)!);
    else {
      void this.open();
      navigator.mediaDevices.addEventListener('devicechange', this.onDevices);
    }
  }
  private set(signal: CameraSignal): void {
    this.signal = signal;
    for (const listener of this.listeners) listener(signal);
  }
  private watchPhone(phoneId: number): void {
    const phone = openPhone(phoneId);
    this.phone = phone;
    const check = (): void => {
      const live = phone.isLive();
      if (live && this.signal.status !== 'live') this.set({ status: 'live', stream: phone.stream });
      else if (!live && this.signal.status === 'live') this.set({ status: 'lost', message: 'The phone is not sending video', stream: phone.stream });
      this.timer = setTimeout(check, this.signal.status === 'live' ? 500 : 50);
    };
    check();
  }
  private readonly onDevices = (): void => { if (this.signal.status === 'lost') { clearTimeout(this.timer); void this.open(); } };

  private async open(): Promise<void> {
    if (this.closed) return;
    const { deviceId, deviceLabel, size, frameRate } = this.camera;
    const [width, height] = size.split('x').map(Number) as [number, number];
    try {
      const device = await findDevice('videoinput', deviceId, deviceLabel);
      if (!device) throw new DOMException('', 'NotFoundError');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: device.deviceId }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: frameRate } } });
      if (this.closed) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', () => { this.stream = null; this.set({ status: 'lost', message: 'Not connected', stream: null }); this.retry(); });
      this.set({ status: 'live', stream });
    } catch (error) {
      if (this.closed) return;
      this.set({ status: 'lost', message: messageFor(error), stream: null });
      this.retry();
    }
  }
  private retry(): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.open(), RETRY_MS); }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    navigator.mediaDevices.removeEventListener('devicechange', this.onDevices);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.phone?.release();
  }
}

const open = new Map<string, { camera: OpenCamera; closing?: ReturnType<typeof setTimeout> | undefined }>();

/** Shows a camera to `listener` until the returned function is called. It stays open briefly, for quick switches. */
export function watchCamera(camera: Camera, listener: (signal: CameraSignal) => void): () => void {
  const key = [camera.deviceId, camera.deviceLabel, camera.size, camera.frameRate].join('|');
  let entry = open.get(key);
  if (!entry) { entry = { camera: new OpenCamera(camera) }; open.set(key, entry); }
  const held = entry;
  clearTimeout(held.closing);
  held.camera.listeners.add(listener);
  listener(held.camera.signal);
  return () => {
    held.camera.listeners.delete(listener);
    if (held.camera.listeners.size > 0) return;
    held.closing = setTimeout(() => { if (held.camera.listeners.size === 0) { held.camera.close(); if (open.get(key) === held) open.delete(key); } }, KEEP_OPEN_MS);
  };
}
