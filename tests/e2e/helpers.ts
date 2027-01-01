import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TEMPLATE = join(tmpdir(), 'production-studio-e2e-template');

export interface Studio { app: ElectronApplication; page: Page; dataDir: string; log: string[] }

/** A data folder of its own for each test file. `ready` starts from an already imported Bible. */
export function newDataDir(ready = true): string {
  const dir = mkdtempSync(join(tmpdir(), 'studio-e2e-'));
  if (ready) cpSync(TEMPLATE, dir, { recursive: true });
  return dir;
}
export const removeDataDir = (dir: string): void => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

export async function launch(dataDir: string, args: string[] = [], extra: Record<string, string> = {}): Promise<Studio> {
  const packaged = process.env.STUDIO_EXE;
  const app = await _electron.launch({
    ...(packaged ? { executablePath: packaged, args } : { args: ['apps/desktop', ...args] }),
    env: { ...(process.env as Record<string, string>), PRODUCTION_STUDIO_DATA_DIR: dataDir, ...extra },
  });
  const log: string[] = [];
  app.process().stdout?.on('data', (d: Buffer) => log.push(d.toString()));
  app.process().stderr?.on('data', (d: Buffer) => log.push(d.toString()));
  const page = await app.firstWindow();
  page.on('pageerror', (e) => log.push(`pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') log.push(`console ${m.text()}`); });
  return { app, page, dataDir, log };
}
export const home = (page: Page) => page.getByRole('heading', { name: 'Home', exact: true });

export async function search(page: Page, query: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(query);
  await page.keyboard.press('Enter');
}
export const verse = (page: Page, n: number) => page.locator(`#scripture-reader [data-verse="${n}"]`);
export const outputPage = (app: ElectronApplication): Page | undefined => app.windows().find((w) => !w.isClosed() && w.url().includes('output.html'));
export async function waitForOutput(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => outputPage(app) !== undefined, { timeout: 15_000 }).toBe(true);
  return outputPage(app)!;
}
export const stage = (output: Page) => output.getByTestId('stage-text');
export const errorsIn = (log: string[]): string[] => log.filter((l) => /pageerror|console |Error:|Uncaught/.test(l));

/** Chromium's own test camera and microphone, so tests never open the real ones. */
export const FAKE_DEVICES = ['--use-fake-device-for-media-stream=device-count=2'];
export const engineWindow = (app: ElectronApplication): Page | undefined => app.windows().find((w) => !w.isClosed() && w.url().includes('engine.html'));

/** Whether the camera picture on a page is changing. */
export const moving = (page: Page): Promise<boolean> => page.evaluate(async () => {
  const video = document.querySelector<HTMLVideoElement>('[data-testid="camera-picture"]')!;
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 36 });
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const read = (): string => { context.drawImage(video, 0, 0, 64, 36); return context.getImageData(0, 0, 64, 36).data.join(); };
  const first = read();
  for (let i = 0; i < 30; i += 1) { await new Promise((r) => setTimeout(r, 100)); if (read() !== first) return true; }
  return false;
});

/** A sine wave as a WAV file. */
export function wav(seconds: number, hertz = 440): Buffer {
  const rate = 48_000;
  const data = Buffer.alloc(seconds * rate * 2);
  for (let i = 0; i < seconds * rate; i += 1) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hertz * i) / rate) * 12_000), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export interface Inspection { width: number; height: number; duration: number; soundSeconds: number; rms: number; framesPerSecond: number; flashes: number[]; beeps: number[] }
const MEDIABUNNY = readFileSync('node_modules/mediabunny/dist/bundles/mediabunny.min.cjs', 'utf8');
/** Reads a recording and measures it: size, length, loudness, and when the picture flashes and the sound beeps. */
export async function inspect(page: Page, path: string): Promise<Inspection> {
  const base64 = readFileSync(path).toString('base64');
  await page.evaluate(`globalThis.Mediabunny ??= (() => { ${MEDIABUNNY}\n; return Mediabunny; })(); undefined`);
  return page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const sound = await new OfflineAudioContext(1, 48_000, 48_000).decodeAudioData(bytes.buffer.slice(0));
    const samples = sound.getChannelData(0);
    let sum = 0;
    const beeps: number[] = [];
    let quietSince = 0;
    for (let i = 0; i < samples.length; i += 1) {
      sum += samples[i]! ** 2;
      if (Math.abs(samples[i]!) > 0.1) { if (i - quietSince > 0.2 * sound.sampleRate) beeps.push(i / sound.sampleRate); quietSince = i; }
    }
    // Every picture is decoded, not played: a window that is covered plays only about one picture a second.
    const media = (globalThis as unknown as { Mediabunny: typeof import('mediabunny') }).Mediabunny;
    const input = new media.Input({ source: new media.BlobSource(new Blob([bytes])), formats: media.ALL_FORMATS });
    const track = (await input.getPrimaryVideoTrack())!;
    const duration = await input.computeDuration();
    const context = new OffscreenCanvas(16, 9).getContext('2d', { willReadFrequently: true })!;
    const flashes: number[] = [];
    let bright = true;
    let frames = 0;
    for await (const sample of new media.VideoSampleSink(track).samples()) {
      frames += 1;
      sample.draw(context, 0, 0, 16, 9);
      const light = context.getImageData(8, 4, 1, 1).data[1]! > 128;
      if (light && !bright) flashes.push(sample.timestamp);
      bright = light;
      sample.close();
    }
    const size = { width: track.displayWidth, height: track.displayHeight };
    return { ...size, duration, soundSeconds: sound.duration, rms: Math.sqrt(sum / samples.length), framesPerSecond: frames / duration, flashes, beeps };
  }, base64);
}

/** For each beep, how long after it the nearest flash comes, in milliseconds. */
export const offsetsOf = ({ flashes, beeps }: Inspection): number[] => beeps.map((b) => Math.round((flashes.reduce((a, f) => (Math.abs(f - b) < Math.abs(a - b) ? f : a), Infinity) - b) * 1000));
export const median = (all: number[]): number => all.toSorted((a, b) => a - b)[all.length >> 1]!;

/** A test film whose picture flashes and sound beeps together, once a second. Made by Chromium itself. */
export async function flashAndBeep(page: Page, seconds: number): Promise<Buffer> {
  return Buffer.from(await page.evaluate(async (length) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    const draw = canvas.getContext('2d')!;
    const context = new AudioContext();
    const target = context.createMediaStreamDestination();
    const gain = new GainNode(context, { gain: 0 });
    const tone = new OscillatorNode(context, { frequency: 880 });
    tone.connect(gain).connect(target);
    tone.start();
    const recorder = new MediaRecorder(new MediaStream([...canvas.captureStream(30).getTracks(), ...target.stream.getTracks()]), { mimeType: 'video/mp4;codecs=avc1.42E01F,mp4a.40.2' });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const begin = context.currentTime + 0.5;
    for (let s = 0; s < length; s += 1) { gain.gain.setValueAtTime(0.5, begin + s); gain.gain.setValueAtTime(0, begin + s + 0.25); }
    recorder.start();
    await new Promise<void>((resolve) => {
      const frame = (): void => {
        const t = context.currentTime - begin;
        draw.fillStyle = t >= 0 && t % 1 < 0.25 ? '#ffffff' : '#000000';
        draw.fillRect(0, 0, 640, 360);
        if (t < length) requestAnimationFrame(frame); else resolve();
      };
      frame();
    });
    const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.stop();
    await stopped;
    await context.close();
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }, seconds), 'base64');
}
/** Answers the next file dialogs with these paths. */
export const chooseFiles = (app: ElectronApplication, paths: string[]): Promise<void> => app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); }, paths);
/** Runs a library operation the way the pages do. */
export const db = <T>(page: Page, operation: string, input?: unknown): Promise<T> => page.evaluate(async ([o, i]) => { const r = await window.studio.db(o as never, i as never) as unknown as { ok: boolean; data: unknown; error: { message: string } }; if (!r.ok) throw new Error(r.error.message); return r.data; }, [operation, input] as const) as Promise<T>;
