import { gainOf, phoneIdOf, type AudioChannel, type AudioLevels, type Level, type OutputFrame } from '@studio/shared';
import { mediaUrl } from '../components/stage/MediaContext';
import { SOUND, follow } from '../media/follow';
import { findDevice } from '../media/cameras';
import { listenToPhone } from '../media/phoneFeed';
import phoneSoundUrl from './phoneSound.worklet?worker&url';

const RAMP_S = 0.02;
/** The limiter raises quiet sound by a fixed amount as a side effect. This takes it back out. */
const LIMITER = { threshold: -3, ratio: 20 };
const MAKEUP = 10 ** ((-0.6 * (LIMITER.threshold - LIMITER.threshold / LIMITER.ratio)) / 20);

class Meter {
  readonly node: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  constructor(context: AudioContext) { this.node = new AnalyserNode(context, { fftSize: 2048 }); this.samples = new Float32Array(2048); }
  read(): Level {
    this.node.getFloatTimeDomainData(this.samples);
    let peak = 0;
    let sum = 0;
    for (const s of this.samples) { const a = Math.abs(s); if (a > peak) peak = a; sum += s * s; }
    const db = (v: number): number => (v > 0.000001 ? Math.max(-90, 20 * Math.log10(v)) : -90);
    return { peak: db(peak), rms: db(Math.sqrt(sum / this.samples.length)) };
  }
}

/** One fader: input, low cut, gain, meter, then the master and, if wanted, the speakers. */
class Channel {
  readonly input: GainNode;
  readonly meter: Meter;
  private readonly lowCut: BiquadFilterNode;
  private readonly gain: GainNode;
  private readonly monitor: GainNode;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private device = '';
  private phone: { node: AudioWorkletNode; stop: () => void } | null = null;
  private shown = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  problem: string | null = null;

  constructor(private readonly context: AudioContext, master: AudioNode, speakers: AudioNode, private settings: AudioChannel, private readonly worklet: Promise<void>) {
    this.input = new GainNode(context);
    this.lowCut = new BiquadFilterNode(context, { type: 'highpass', frequency: 10 });
    this.gain = new GainNode(context, { gain: 0 });
    this.monitor = new GainNode(context, { gain: 0 });
    this.meter = new Meter(context);
    this.input.connect(this.lowCut).connect(this.gain);
    this.gain.connect(this.meter.node);
    this.gain.connect(master);
    this.gain.connect(this.monitor).connect(speakers);
    this.apply(settings);
  }
  apply(settings: AudioChannel): void {
    this.settings = settings;
    const now = this.context.currentTime;
    this.gain.gain.setTargetAtTime(settings.muted || (settings.whenShown && !this.shown) ? 0 : gainOf(settings.gainDb), now, RAMP_S);
    this.monitor.gain.setTargetAtTime(settings.monitor ? 1 : 0, now, RAMP_S);
    this.lowCut.frequency.setTargetAtTime(settings.lowCut ? 100 : 10, now, RAMP_S);
    const device = `${settings.deviceId}|${settings.deviceLabel}`;
    if (settings.kind === 'input' && device !== this.device) { this.device = device; void this.open(); }
  }
  /** Tells the channel whether the camera it belongs to is on air. */
  setShown(cameras: Set<string>): void {
    const shown = cameras.has(this.settings.deviceId ?? '');
    if (shown === this.shown) return;
    this.shown = shown;
    this.apply(this.settings);
  }
  /** A phone's sound comes with its own times and is played by them, which keeps it with the picture. */
  private async openPhone(phoneId: number, wanted: string): Promise<void> {
    await this.worklet;
    if (this.closed || this.device !== wanted) return;
    const node = new AudioWorkletNode(this.context, 'phone-sound', { numberOfInputs: 0, outputChannelCount: [1] });
    node.port.onmessage = ({ data }: MessageEvent<{ receiving: boolean; missing: number; jumps: number }>) => { this.problem = data.receiving ? null : 'No sound from the phone'; this.phoneSound = data; };
    node.connect(this.input);
    this.phone = { node, stop: listenToPhone(phoneId, (port) => node.port.postMessage(port, [port])) };
  }
  phoneSound: { missing: number; jumps: number } | null = null;
  private async open(): Promise<void> {
    clearTimeout(this.timer);
    this.disconnect();
    const wanted = this.device;
    const phoneId = phoneIdOf(this.settings.deviceId ?? '');
    if (phoneId !== null) { await this.openPhone(phoneId, wanted); return; }
    try {
      const device = await findDevice('audioinput', this.settings.deviceId ?? '', this.settings.deviceLabel);
      if (!device) throw new DOMException('', 'NotFoundError');
      // Processing meant for calls would spoil music and speech from a mixer.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: device.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (this.closed || this.device !== wanted) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      this.problem = null;
      this.source = this.context.createMediaStreamSource(stream);
      this.source.connect(this.input);
      stream.getAudioTracks()[0]?.addEventListener('ended', () => { this.problem = 'Not connected'; this.disconnect(); this.retry(); });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      this.problem = name === 'NotAllowedError' ? 'Windows is blocking the microphone. Allow desktop apps to use it in Windows Settings.' : name === 'NotReadableError' ? 'Another program is using this input.' : 'Not connected';
      if (!this.closed) this.retry();
    }
  }
  private retry(): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.open(), 2000); }
  private disconnect(): void {
    if (this.phone) { this.phone.stop(); this.phone.node.port.postMessage(null); this.phone.node.disconnect(); this.phone = null; }
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = null;
    this.stream = null;
  }
  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.disconnect();
    this.gain.disconnect();
    this.monitor.disconnect();
  }
}

interface Playing { element: HTMLAudioElement; gain: GainNode; timer: ReturnType<typeof setInterval> }

/** All sound: inputs and media, to the recording and to the speakers. */
export class Mixer {
  private readonly context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48_000 });
  private readonly master = new GainNode(this.context);
  private readonly masterMeter = new Meter(this.context);
  private readonly speakers = new GainNode(this.context);
  private readonly speakerLevel = new GainNode(this.context);
  private readonly delay = new DelayNode(this.context, { maxDelayTime: 1 });
  private readonly recording = new MediaStreamAudioDestinationNode(this.context, { channelCount: 2 });
  private readonly worklet = this.context.audioWorklet.addModule(phoneSoundUrl);
  private readonly channels = new Map<number, Channel>();
  private readonly playing = new Map<number, Playing>();
  private mediaChannel: Channel | null = null;
  private frame: OutputFrame | null = null;
  private speakerId: string | null = '';

  constructor() {
    const limiter = new DynamicsCompressorNode(this.context, { ...LIMITER, knee: 0, attack: 0.002, release: 0.2 });
    this.master.connect(limiter).connect(new GainNode(this.context, { gain: MAKEUP })).connect(this.masterMeter.node).connect(this.delay).connect(this.recording);
    this.speakers.connect(this.speakerLevel).connect(this.context.destination);
  }
  get track(): MediaStreamTrack { return this.recording.stream.getAudioTracks()[0]!; }

  configure(channels: AudioChannel[], masterGainDb: number, soundDelayMs: number, monitorDeviceId: string | null): void {
    const now = this.context.currentTime;
    this.master.gain.setTargetAtTime(gainOf(masterGainDb), now, RAMP_S);
    this.delay.delayTime.setTargetAtTime(soundDelayMs / 1000, now, RAMP_S);
    this.speakerLevel.gain.setTargetAtTime(gainOf(masterGainDb), now, RAMP_S);
    for (const settings of channels) {
      const existing = this.channels.get(settings.id);
      if (existing) existing.apply(settings);
      else {
        const channel = new Channel(this.context, this.master, this.speakers, settings, this.worklet);
        channel.setShown(this.onAir());
        this.channels.set(settings.id, channel);
        if (settings.kind === 'media') { this.mediaChannel = channel; this.updateMedia(); }
      }
    }
    for (const [id, channel] of this.channels) if (!channels.some((c) => c.id === id)) { channel.close(); this.channels.delete(id); }
    if (monitorDeviceId !== this.speakerId) {
      this.speakerId = monitorDeviceId;
      // An unplugged speaker falls back to the Windows default rather than to silence.
      (this.context as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(monitorDeviceId ?? '').catch(() => { this.speakerId = ''; });
    }
  }

  setFrame(frame: OutputFrame): void {
    this.frame = frame;
    this.updateMedia();
    const onAir = this.onAir();
    for (const channel of this.channels.values()) channel.setShown(onAir);
  }
  /** The devices of the cameras in the scene on air. */
  private onAir(): Set<string> {
    const { scene = null, cameras = [] } = this.frame?.program ?? {};
    return new Set(scene?.layers.flatMap((l) => (l.kind === 'camera' && l.visible ? cameras.filter((c) => c.id === l.cameraId).map((c) => c.deviceId) : [])));
  }

  private updateMedia(): void {
    const { frame, mediaChannel } = this;
    if (!frame || !mediaChannel) return;
    const wanted = new Map<number, boolean>();
    for (const layer of frame.program.scene?.layers ?? []) {
      if (layer.kind !== 'media' || !layer.visible || !layer.sound) continue;
      if (frame.program.media.some((m) => m.id === layer.mediaId && m.kind !== 'image')) wanted.set(layer.mediaId, layer.loop);
    }
    const fade = Math.max(0.03, frame.program.take.durationMs / 1000);
    for (const [id, item] of this.playing) if (!wanted.has(id)) { this.playing.delete(id); this.finish(item, fade); }
    for (const id of wanted.keys()) {
      if (this.playing.has(id)) { this.sync(id); continue; }
      const element = new Audio();
      element.crossOrigin = 'anonymous';
      element.preload = 'auto';
      element.src = mediaUrl(id);
      const gain = new GainNode(this.context, { gain: 0 });
      gain.gain.linearRampToValueAtTime(1, this.context.currentTime + fade);
      this.context.createMediaElementSource(element).connect(gain).connect(mediaChannel.input);
      element.addEventListener('loadedmetadata', () => this.sync(id));
      this.playing.set(id, { element, gain, timer: setInterval(() => this.sync(id), 200) });
    }
  }
  private sync(id: number): void {
    const item = this.playing.get(id);
    const { program } = this.frame!;
    const transport = program.transports[id];
    const layer = program.scene?.layers.find((l) => l.kind === 'media' && l.mediaId === id);
    if (item && transport && layer?.kind === 'media') follow(item.element, transport, layer.loop, SOUND);
  }
  private finish(item: Playing, fade: number): void {
    clearInterval(item.timer);
    const now = this.context.currentTime;
    item.gain.gain.cancelScheduledValues(now);
    item.gain.gain.setValueAtTime(item.gain.gain.value, now);
    item.gain.gain.linearRampToValueAtTime(0, now + fade);
    setTimeout(() => { item.element.pause(); item.element.removeAttribute('src'); item.element.load(); item.gain.disconnect(); }, fade * 1000 + 50);
  }

  levels(): AudioLevels {
    const channels: Record<number, Level> = {};
    const problems: Record<number, string> = {};
    for (const [id, channel] of this.channels) { channels[id] = channel.meter.read(); if (channel.problem) problems[id] = channel.problem; }
    return { channels, master: this.masterMeter.read(), problems };
  }
}
