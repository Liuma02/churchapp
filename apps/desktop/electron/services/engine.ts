import { CHANNELS, mediaInScene, type EngineCommand, type EngineEvent, type OutputFrame, type Settings } from '@studio/shared';
import { MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from 'electron';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createHiddenWindow, type HiddenWindow } from '../windows/hidden';
import type { DatabaseClient } from './databaseClient';
import type { ProductionController } from './production';
import { RecordingFile } from './recordings';

const IDLE_MS = 5000;
/** The class id under which OBS Studio registers its virtual camera with Windows. */
const OBS_CAMERA = 'HKLM\\SOFTWARE\\Classes\\CLSID\\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}';
const VIRTUAL_CAMERA_SIZE = { width: 1280, height: 720 };

interface Sources {
  production: ProductionController;
  database: DatabaseClient;
  settings: () => Settings;
  frame: () => OutputFrame;
  recordingsFolder: () => string;
  virtualCameraWorker: string;
}

/**
 * The engine is a hidden page that mixes sound, records, and feeds the virtual camera. It only runs while one of
 * those is needed. It draws the programme with the same component as the output, so all three show the same picture.
 */
export class Engine extends EventEmitter<{ levels: [unknown]; recordings: []; window: [HiddenWindow] }> {
  window: HiddenWindow | null = null;
  private ready = false;
  private waiting: Array<() => void> = [];
  private idle: NodeJS.Timeout | null = null;
  private watching = false;
  private recording: RecordingFile | null = null;
  private writes: Promise<void> = Promise.resolve();
  private camera: UtilityProcess | null = null;

  constructor(private readonly sources: Sources) { super(); }

  isEngine(sender: WebContents): boolean { return this.window?.webContents === sender; }

  /** Starts or stops the engine to suit what is happening, and passes on the newest picture and sound settings. */
  sync(): void {
    if (this.needed()) {
      if (this.idle) { clearTimeout(this.idle); this.idle = null; }
      if (!this.window) this.open();
      if (this.ready) this.sendAll();
    } else if (this.window && !this.idle) {
      this.sendAll(); // lets sound fade out before the engine closes
      this.idle = setTimeout(() => { this.idle = null; if (!this.needed()) this.close(); }, IDLE_MS);
    }
  }
  watch(watching: boolean): void { this.watching = watching; this.sync(); }

  prepareFollowing(cameraId: number | null): void { this.choosing = cameraId; this.sync(); }
  private choosing: number | null = null;

  private needed(): boolean {
    const { state, library } = this.sources.production;
    const audible = library.scenes.find((s) => s.id === state.program)?.layers.some((l) => l.kind === 'media' && l.visible && l.sound && library.media.some((m) => m.id === l.mediaId && m.kind !== 'image')) ?? false;
    return this.watching || this.choosing !== null || this.sources.production.followOrder() !== null || this.usesPicture() || (audible && mediaInScene(library.scenes.find((s) => s.id === state.program)).length > 0) || library.audio.some((a) => a.kind === 'input' && a.monitor && !a.muted);
  }
  private usesPicture(): boolean {
    const { recording, virtualCamera } = this.sources.production.state;
    return ['starting', 'on', 'stopping'].includes(recording.status) || ['starting', 'on'].includes(virtualCamera.status);
  }

  private open(): void {
    this.ready = false;
    const window = createHiddenWindow('engine', this.size(), () => this.crashed(window));
    this.window = window;
    this.emit('window', window);
  }
  private close(): void { this.window?.destroy(); this.window = null; this.ready = false; }
  private size(): { width: number; height: number } { const [width, height] = this.sources.settings().pictureSize.split('x').map(Number) as [number, number]; return { width, height }; }

  onReady(): void {
    this.ready = true;
    this.sendAll();
    for (const go of this.waiting.splice(0)) go();
  }
  private whenReady(): Promise<void> {
    this.sync();
    return this.ready ? Promise.resolve() : new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The recording engine did not start.')), 15_000);
      this.waiting.push(() => { clearTimeout(timer); resolve(); });
    });
  }
  private send(command: EngineCommand): void { if (this.ready) this.window?.send(CHANNELS.engineCommand, command); }
  private sendAll(): void {
    const { masterGainDb, soundDelayMs, monitorDeviceId } = this.sources.settings();
    this.send({ type: 'video', active: this.usesPicture() });
    this.send({ type: 'frame', frame: this.sources.frame() });
    this.send({ type: 'audio', channels: this.sources.production.library.audio, masterGainDb, soundDelayMs, monitorDeviceId });
    this.send({ type: 'follow', order: this.sources.production.followOrder(), prepare: this.sources.production.library.cameras.find((c) => c.id === this.choosing) ?? null });
  }
  /** Capturing a page needs a user gesture; the operator's click on Record happened in another window. */
  private async sendAsGesture(command: EngineCommand): Promise<void> {
    await this.window?.webContents.executeJavaScript('undefined', true);
    this.send(command);
  }

  async startRecording(): Promise<void> {
    const { production, database, recordingsFolder } = this.sources;
    if (['starting', 'on', 'stopping'].includes(production.state.recording.status)) return;
    production.setRecording({ status: 'starting' }, 0);
    try {
      this.window?.resize(this.size().width, this.size().height);
      await this.whenReady();
      this.recording = await RecordingFile.create(recordingsFolder(), this.size(), database);
      this.writes = Promise.resolve();
      this.emit('recordings');
      await this.sendAsGesture({ type: 'record', ...this.size() });
    } catch (error) { await this.endRecording('interrupted', null, error instanceof Error ? error.message : String(error)); }
  }
  stopRecording(): void {
    if (this.sources.production.state.recording.status !== 'on') return;
    this.sources.production.setRecording({ status: 'stopping' });
    this.send({ type: 'record-stop' });
  }

  private async endRecording(status: 'complete' | 'interrupted', durationMs: number | null, problem: string | null): Promise<void> {
    const file = this.recording;
    this.recording = null;
    await this.writes;
    await file?.finish(status, durationMs);
    this.sources.production.setRecording(problem ? { status: 'error', message: problem } : { status: 'off' });
    this.emit('recordings');
    this.sync();
  }

  onChunk(chunk: Uint8Array): void {
    const file = this.recording;
    if (!file) return;
    this.writes = this.writes.then(async () => {
      const problem = await file.write(chunk);
      const { recording } = this.sources.production.state;
      this.sources.production.setRecording(recording, file.bytes);
      if (problem && recording.status === 'on') {
        this.send({ type: 'record-stop' });
        this.diskProblem = problem;
        this.sources.production.setRecording({ status: 'stopping' });
      }
    });
  }
  private diskProblem: string | null = null;

  onEvent(event: EngineEvent): void {
    switch (event.type) {
      case 'levels': this.emit('levels', event.levels); break;
      case 'follow-view': case 'follow-status': this.sources.production.onFollow(event); break;
      case 'recording': this.sources.production.setRecording({ status: 'on', since: Date.now() }); break;
      case 'recorded': { const problem = this.diskProblem; this.diskProblem = null; void this.endRecording('complete', event.durationMs, problem); break; }
      case 'record-failed': void this.endRecording('interrupted', null, event.message); break;
      case 'camera-failed': this.stopVirtualCamera({ status: 'error', message: event.message });
    }
  }

  async startVirtualCamera(): Promise<void> {
    const { production } = this.sources;
    if (this.camera) return;
    production.setVirtualCamera({ status: 'starting' });
    try {
      if (!(await registryHas(OBS_CAMERA))) throw new Error('The virtual camera uses the driver that comes with OBS Studio. Install OBS Studio, then try again.');
      await this.whenReady();
      const { width, height } = VIRTUAL_CAMERA_SIZE;
      const camera = utilityProcess.fork(this.sources.virtualCameraWorker, [`${width}x${height}`], { serviceName: 'Production Studio Virtual Camera', stdio: 'inherit' });
      this.camera = camera;
      await new Promise<void>((resolve, reject) => {
        camera.once('message', (m: { type: string; message?: string }) => { if (m.type === 'ready') resolve(); else reject(new Error(m.message)); });
        camera.once('exit', () => reject(new Error('The virtual camera could not start.')));
      });
      camera.on('exit', (code) => { if (this.camera === camera) { console.error(`[virtual-camera] the process ended with code ${code}`); this.camera = null; this.stopVirtualCamera({ status: 'error', message: 'The virtual camera stopped unexpectedly.' }); } });
      this.connectCamera();
      production.setVirtualCamera({ status: 'on', since: Date.now() });
    } catch (error) { this.stopVirtualCamera({ status: 'error', message: error instanceof Error ? error.message : String(error) }); }
  }
  private connectCamera(): void {
    if (!this.camera || !this.window) return;
    const { port1, port2 } = new MessageChannelMain();
    this.camera.postMessage('frames', [port1]);
    this.window.port('virtual-camera', port2);
    void this.sendAsGesture({ type: 'camera-start' });
  }
  stopVirtualCamera(result: { status: 'off' } | { status: 'error'; message: string } = { status: 'off' }): void {
    const camera = this.camera;
    this.camera = null;
    camera?.postMessage('stop');
    if (camera) setTimeout(() => camera.kill(), 1500);
    this.send({ type: 'camera-stop' });
    this.sources.production.setVirtualCamera(result);
    this.sync();
  }

  private crashed(window: HiddenWindow): void {
    if (this.window !== window) return;
    console.error('[engine] the engine page ended and is being rebuilt');
    this.window = null;
    this.ready = false;
    if (this.recording || this.sources.production.state.recording.status === 'starting') void this.endRecording('interrupted', null, 'Recording stopped because the engine failed. What was recorded is saved. Start again to continue.');
    this.sync();
    if (this.camera) void this.whenReady().then(() => this.connectCamera(), () => this.stopVirtualCamera({ status: 'error', message: 'The virtual camera stopped unexpectedly.' }));
  }

  /** Finishes a running recording properly before the application closes. */
  async dispose(): Promise<void> {
    if (this.sources.production.state.recording.status === 'on') {
      this.stopRecording();
      await Promise.race([new Promise<void>((resolve) => { const check = (): void => { if (this.recording) setTimeout(check, 50); else resolve(); }; check(); }), new Promise((resolve) => setTimeout(resolve, 5000))]);
      await this.writes;
    }
    if (this.recording) await this.recording.finish('interrupted', null);
    if (this.camera) this.stopVirtualCamera();
    if (this.idle) clearTimeout(this.idle);
    this.close();
  }
}

const registryHas = (key: string): Promise<boolean> => new Promise((resolve) => { execFile('reg', ['query', key], { windowsHide: true }, (error) => resolve(!error)); });
