import { phoneMessageSchema, type FeedChunk, type FeedRequest, type TimedSound, type PhoneControl, type PhoneInfo, type PhoneStatus, type ReceiverToServer, type ServerToReceiver } from '@studio/shared';
import { h264Codec } from './media/h264';
import { readSound } from './media/soundPacket';
import { Timeline } from './media/timeline';
import { onPort } from './media/ports';

const REPORT_MS = 1000;
const GONE_AFTER_MS = 60_000;
const DECODERS: Record<string, string> = { 'video/VP8': 'vp8', 'video/VP9': 'vp09.00.10.08', 'video/H265': 'hev1.1.6.L120.90' };
const PREFERRED = ['video/H264', 'video/VP8', 'video/VP9'];

class Phone {
  status: PhoneStatus['status'] = 'connecting';
  connection: PhoneStatus['connection'] = null;
  info: PhoneInfo | null = null;
  since = performance.now();
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private worker: Worker | null = null;
  private codec = '';
  private size = { width: 0, height: 0 };
  private frames = 0;
  private bytes = 0;
  private lost = { packets: 0, received: 0 };
  /** Difference between the phone's clock and this one, from the quickest round trip. */
  private clock: { offset: number; roundTrip: number } | null = null;
  private delays: number[] = [];
  /** Every page reads the same computer clock, `Date.now()`, so a time worked out here holds in all of them. */
  readonly timeline = new Timeline();
  measured = { frameRate: 0, bitrateKbps: 0, lossPercent: 0, latencyMs: null as number | null };

  constructor(readonly id: number, private readonly emit: (chunk: FeedChunk) => void, private readonly emitSound: (phoneId: number, sound: TimedSound) => void, private readonly sendCable: (text: string) => void) {}

  async answer(sdp: string, info: PhoneInfo): Promise<string> {
    this.closeVideo();
    this.info = info;
    this.setStatus('connecting');
    this.connection = 'wifi';
    // Local addresses only: no STUN or TURN server is ever contacted.
    const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
    this.pc = pc;
    pc.ondatachannel = ({ channel }) => {
      if (channel.label === 'sound') { channel.binaryType = 'arraybuffer'; channel.onmessage = ({ data }) => { if (this.pc === pc && data instanceof ArrayBuffer) this.sound(data); }; return; }
      this.channel = channel;
      channel.onmessage = ({ data }) => this.message(String(data));
    };
    pc.ontrack = ({ receiver, transceiver }) => {
      const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
      const wanted = PREFERRED.flatMap((m) => codecs.filter((c) => c.mimeType === m));
      transceiver.setCodecPreferences([...wanted, ...codecs.filter((c) => c.mimeType === 'video/rtx')]);
      // The encoded pictures are taken as they arrive and passed on, so this page never decodes them.
      const worker = new Worker(new URL('./receiver.worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<{ key: boolean; timestamp: number; mimeType: string; width: number; height: number; data: ArrayBuffer }>) => {
        if (this.pc !== pc) return;
        if (data.key && data.width) this.size = { width: data.width, height: data.height };
        this.picture(data.key, Math.round((data.timestamp * 1000) / 90), data.mimeType, data.data);
      };
      receiver.transform = new RTCRtpScriptTransform(worker, {});
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === 'connected') { this.setStatus('connected'); this.keyframe(); }
      else if (['failed', 'closed'].includes(pc.connectionState)) { this.closeVideo(); this.setStatus('reconnecting'); }
      else if (pc.connectionState === 'disconnected') this.setStatus('reconnecting');
    };
    // Without this line the phone sends turned pictures with a note to turn them back. Asking it not to means it turns them itself.
    await pc.setRemoteDescription({ type: 'offer', sdp: sdp.replace(/^a=extmap:\d+ urn:3gpp:video-orientation\r?\n/gm, '') });
    await pc.setLocalDescription();
    await new Promise<void>((resolve) => {
      if (pc.iceGatheringState === 'complete') { resolve(); return; }
      const timer = setTimeout(resolve, 2000);
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); } };
    });
    return pc.localDescription!.sdp;
  }

  openCable(): void { this.closeVideo(); this.connection = 'usb'; this.setStatus('connected'); this.keyframe(); }
  cableFrame(key: boolean, timestamp: number, data: ArrayBuffer): void {
    if (this.clock) this.delays.push(performance.timeOrigin + performance.now() - (timestamp / 1000 - this.clock.offset));
    if (this.info) this.size = { width: this.info.width, height: this.info.height };
    this.picture(key, timestamp, 'video/H264', data);
  }
  closeCable(): void { if (this.connection === 'usb') this.setStatus('reconnecting'); }

  private picture(key: boolean, timestamp: number, mimeType: string, data: ArrayBuffer): void {
    this.frames += 1;
    this.bytes += data.byteLength;
    const due = this.timeline.pictureDue(timestamp / 1000, Date.now(), (this.info?.captureMs ?? 0) + (this.info?.encodeMs ?? 0));
    if (key) this.codec = mimeType === 'video/H264' ? (h264Codec(new Uint8Array(data)) ?? 'avc1.42E01F') : (DECODERS[mimeType] ?? '');
    if (this.codec) this.emit({ t: 'chunk', phoneId: this.id, key, timestamp, codec: this.codec, due, data });
  }
  sound(data: ArrayBuffer): void {
    const packet = readSound(data);
    if (!packet) return;
    const due = this.timeline.soundDue(packet.stream, (packet.start / packet.rate) * 1000, Date.now(), this.info?.soundMs ?? 0);
    this.emitSound(this.id, { ...packet, due });
  }

  message(raw: string): void {
    let value: unknown;
    try { value = JSON.parse(raw); } catch { return; }
    const parsed = phoneMessageSchema.safeParse(value);
    if (!parsed.success) return;
    if (parsed.data.type === 'info') { this.info = parsed.data; return; }
    const now = performance.timeOrigin + performance.now();
    const roundTrip = now - parsed.data.t;
    if (roundTrip >= 0 && (!this.clock || roundTrip <= this.clock.roundTrip * 1.2)) this.clock = { offset: parsed.data.clock - (parsed.data.t + roundTrip / 2), roundTrip };
  }
  control(message: PhoneControl): void {
    const json = JSON.stringify(message);
    if (this.connection === 'usb') this.sendCable(json);
    else if (this.channel?.readyState === 'open') this.channel.send(json);
  }
  keyframe(): void { if (this.connection === 'usb') this.control({ type: 'keyframe' }); else this.worker?.postMessage('keyframe'); }

  async measure(seconds: number): Promise<void> {
    this.timeline.adjust(Date.now());
    this.control({ type: 'ping', t: performance.timeOrigin + performance.now() });
    this.measured.frameRate = Math.round(this.frames / seconds);
    this.measured.bitrateKbps = Math.round((this.bytes * 8) / 1000 / seconds);
    this.frames = 0;
    this.bytes = 0;
    if (this.connection === 'usb') {
      this.measured.lossPercent = 0;
      if (this.delays.length > 0) this.measured.latencyMs = Math.max(0, Math.round(this.delays.reduce((a, b) => a + b, 0) / this.delays.length));
      this.delays = [];
      return;
    }
    if (!this.pc) return;
    let roundTrip: number | null = null;
    for (const report of (await this.pc.getStats()).values() as IterableIterator<Record<string, unknown> & { type: string }>) {
      if (report.type === 'candidate-pair' && report.nominated && typeof report.currentRoundTripTime === 'number') roundTrip = report.currentRoundTripTime * 1000;
      if (report.type === 'inbound-rtp' && report.kind === 'video') {
        const [packets, received] = [Number(report.packetsLost ?? 0), Number(report.packetsReceived ?? 0)];
        const [lost, got] = [Math.max(0, packets - this.lost.packets), received - this.lost.received];
        this.lost = { packets, received };
        this.measured.lossPercent = lost + got > 0 ? Math.round((lost / (lost + got)) * 1000) / 10 : 0;
      }
    }
    this.measured.latencyMs = roundTrip === null ? null : Math.round(roundTrip / 2 + (this.info?.encodeMs ?? 0));
  }

  report(): PhoneStatus {
    const { info, measured } = this;
    const live = this.status === 'connected';
    const target = info?.frameRate || 30;
    const quality = !live || measured.frameRate === 0 ? (live ? 'poor' : null)
      : measured.lossPercent > 5 || measured.frameRate < target * 0.5 || (measured.latencyMs ?? 0) > 400 ? 'poor'
      : measured.lossPercent > 1 || measured.frameRate < target * 0.8 || (measured.latencyMs ?? 0) > 150 ? 'fair' : 'good';
    return {
      id: this.id, status: this.status, connection: this.connection, app: info?.app ?? null, cameras: info?.cameras ?? [], cameraId: info?.cameraId ?? null,
      ...this.size, frameRate: live ? measured.frameRate : 0, latencyMs: live ? measured.latencyMs : null, bitrateKbps: live ? measured.bitrateKbps : 0, lossPercent: measured.lossPercent, quality,
      sound: live ? (info?.sound ?? null) : null, heldMs: live && this.timeline.hasSound(Date.now()) ? Math.round(this.timeline.heldMs) : null, problem: info?.problem ?? null,
    };
  }
  setStatus(status: PhoneStatus['status']): void { if (status !== this.status) { this.status = status; this.since = performance.now(); publish(); } }
  closeVideo(): void {
    const pc = this.pc;
    this.pc = null;
    this.channel = null;
    pc?.close();
    this.worker?.terminate();
    this.worker = null;
    this.lost = { packets: 0, received: 0 };
    this.clock = null;
  }
}

const phones = new Map<number, Phone>();
const subscribers = new Map<MessagePort, Set<number>>();
const corrections = new Map<number, number>();
const ears = new Map<MessagePort, number>();
let server: MessagePort | null = null;
const toServer = (message: ReceiverToServer): void => server?.postMessage(message);
const publish = (): void => window.studioReceiver.status([...phones.values()].map((p) => p.report()));

function emit(chunk: FeedChunk): void {
  for (const [port, wanted] of subscribers) if (wanted.has(chunk.phoneId)) port.postMessage(chunk);
}
function emitSound(phoneId: number, sound: TimedSound): void {
  for (const [port, wanted] of ears) if (wanted === phoneId) port.postMessage(sound);
}
function phone(id: number): Phone {
  let found = phones.get(id);
  if (!found) { found = new Phone(id, emit, emitSound, (text) => toServer({ t: 'usb-send', phoneId: id, text })); found.timeline.correctionMs = corrections.get(id) ?? 0; phones.set(id, found); }
  return found;
}

onPort('server', (port) => {
  server?.close();
  server = port;
  port.onmessage = ({ data }: MessageEvent<ServerToReceiver>) => {
    switch (data.t) {
      case 'offer': {
        const info = phoneMessageSchema.safeParse(data.info);
        const reply = (sdp: string | null): void => toServer({ t: 'answer', request: data.request, sdp });
        if (!info.success || info.data.type !== 'info') { reply(null); break; }
        phone(data.phoneId).answer(data.sdp, info.data).then(reply, (error: unknown) => { console.error('[receiver]', error); reply(null); });
        break;
      }
      case 'usb-open': phone(data.phoneId).openCable(); break;
      case 'usb-text': phones.get(data.phoneId)?.message(data.text); break;
      case 'usb-frame': phones.get(data.phoneId)?.cableFrame(data.key, data.timestamp, data.data); break;
      case 'usb-sound': phones.get(data.phoneId)?.sound(data.data); break;
      case 'usb-close': phones.get(data.phoneId)?.closeCable();
    }
  };
});
onPort('feed', (port) => {
  const wanted = new Set<number>();
  subscribers.set(port, wanted);
  port.onmessage = ({ data, ports: [ear] }: MessageEvent<FeedRequest>) => {
    if (data.t === 'listen') { if (ear) { ears.set(ear, data.phoneId); ear.addEventListener('close', () => ears.delete(ear)); ear.start(); } }
    else if (data.t === 'unsubscribe') wanted.delete(data.phoneId);
    else { if (data.t === 'subscribe') wanted.add(data.phoneId); phones.get(data.phoneId)?.keyframe(); }
  };
  port.addEventListener('close', () => subscribers.delete(port));
});
window.studioReceiver.onControl(({ phoneId, control }) => {
  if (control.type === 'sync') { corrections.set(phoneId, control.ms); const known = phones.get(phoneId); if (known) known.timeline.correctionMs = control.ms; return; }
  const target = phones.get(phoneId);
  target?.control(control);
  if (control.type === 'forgotten') { setTimeout(() => target?.closeVideo(), 300); phones.delete(phoneId); publish(); }
});

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const seconds = (now - last) / 1000;
  last = now;
  void Promise.all([...phones.values()].map((p) => p.measure(seconds).catch(() => undefined))).then(() => {
    for (const p of phones.values()) if (p.status === 'reconnecting' && now - p.since > GONE_AFTER_MS) p.setStatus('offline');
    publish();
  });
}, REPORT_MS);
window.studioReceiver.ready();
