import type { PhonesState, ProductionCommand, ProductionLibrary, ProductionState, Recording } from '@studio/shared';
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { FAKE_DEVICES, db, engineWindow, home, inspect, launch, median, newDataDir, offsetsOf, removeDataDir, waitForOutput, type Studio } from './helpers';

// A second browser plays the phone. Its camera flashes at the moment its microphone beeps, so a recording made by
// the application shows how far picture and sound have moved apart on the way.
const PORT = 47910;
const HOST = '127.0.0.2';
test.describe.configure({ mode: 'serial' });
let studio: Studio;
let browser: Browser;
let context: BrowserContext;
let phone: Page;
const send = (command: ProductionCommand): Promise<unknown> => studio.page.evaluate((c) => window.studio.production.send(c), command);
const status = (): Promise<string> => studio.page.evaluate(async () => (await window.studio.production.state() as ProductionState).recording.status);
const phones = async (): Promise<PhonesState['phones']> => (await studio.page.evaluate(() => window.studio.phones.state())).phones;
const card = () => studio.page.getByRole('article').first();
const channel = async () => (await db<ProductionLibrary>(studio.page, 'production.library')).audio.find((a) => a.deviceId?.startsWith('phone:'))!;

function flashingPhone(): void {
  let audio: AudioContext | null = null;
  let begin = 0;
  const start = (): AudioContext => { audio ??= new AudioContext(); if (!begin) begin = audio.currentTime + 1; return audio; };
  navigator.mediaDevices.enumerateDevices = async () => [{ deviceId: 'test', kind: 'videoinput', label: 'Back camera', groupId: '', toJSON: () => ({}) }];
  navigator.mediaDevices.getUserMedia = async (wanted) => {
    const context = start();
    if (wanted?.audio) {
      const target = context.createMediaStreamDestination();
      const gain = new GainNode(context, { gain: 0 });
      const tone = new OscillatorNode(context, { frequency: 880 });
      tone.connect(gain).connect(target);
      tone.start();
      const first = Math.max(0, Math.ceil(context.currentTime - begin));
      for (let s = first; s < first + 600; s += 1) { gain.gain.setValueAtTime(0.5, begin + s); gain.gain.setValueAtTime(0, begin + s + 0.25); }
      return target.stream;
    }
    const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    const draw = canvas.getContext('2d')!;
    const stream = canvas.captureStream(30);
    let n = 0;
    const frame = (): void => {
      const t = context.currentTime - begin;
      draw.fillStyle = t >= 0 && t % 1 < 0.25 ? '#ffffff' : '#000000';
      draw.fillRect(0, 0, 1280, 720);
      draw.fillStyle = (n += 1) % 2 ? '#222222' : '#111111';
      draw.fillRect(0, 0, 40, 40);
      if (stream.active) requestAnimationFrame(frame);
    };
    frame();
    return stream;
  };
}
async function pairingUrl(): Promise<URL> {
  await studio.page.getByRole('button', { name: 'Pair a phone' }).click();
  return new URL((await studio.page.getByTestId('pairing-code').getAttribute('data-url'))!.replace(/\/\/[\d.]+:/, `//${HOST}:`));
}
async function openPhone(url: string): Promise<void> {
  phone = await context.newPage();
  phone.on('console', (m) => { if (m.type() === 'error') console.log('phone:', m.text()); });
  phone.on('pageerror', (e) => console.log('phone:', e.message));
  await phone.goto(url);
  await phone.getByRole('button', { name: 'Start camera' }).click();
  await expect(phone.locator('#status')).toContainText('Live to', { timeout: 20_000 });
  await expect(phone.getByRole('button', { name: 'Mic on' })).toBeVisible();
  await studio.page.keyboard.press('Control+5');
  await expect(card()).toContainText(/SoundOn, held \d+ ms to match/, { timeout: 15_000 });
}
async function record(ms: number): Promise<Awaited<ReturnType<typeof inspect>>> {
  await send({ type: 'START_RECORDING' });
  await expect.poll(status, { timeout: 25_000 }).toBe('on');
  await studio.page.waitForTimeout(ms);
  await send({ type: 'STOP_RECORDING' });
  await expect.poll(status, { timeout: 25_000 }).toBe('off');
  const [recording] = await db<Recording[]>(studio.page, 'recordings.list');
  return inspect(studio.page, recording!.path);
}
async function measure(route: string): Promise<void> {
  const facts = await record(14_000);
  const offsets = offsetsOf(facts);
  console.log(`${route}, picture after sound, ms: ${offsets.join(', ')}; median ${median(offsets)}; held ${(await phones()).find((p) => p.status === 'connected')?.heldMs} ms; sound level ${facts.rms.toFixed(3)}`);
  expect(offsets.length).toBeGreaterThanOrEqual(9);
  expect(Math.abs(median(offsets.slice(2)))).toBeLessThan(60);
}

test.beforeAll(async () => {
  studio = await launch(newDataDir(), FAKE_DEVICES, { PRODUCTION_STUDIO_PHONE_PORT: String(PORT), PRODUCTION_STUDIO_PHONE_HOST: HOST });
  await expect(home(studio.page)).toBeVisible();
  browser = await chromium.launch({ channel: 'msedge' });
  context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  await context.addInitScript(flashingPhone);
  await studio.page.keyboard.press('Control+5');
  await studio.page.getByRole('checkbox', { name: 'Off' }).check();
});
test.afterAll(async () => { await browser.close(); await studio.app.close(); removeDataDir(studio.dataDir); });

test('sound arrives with the picture over Wi-Fi and stays with it in a recording', async () => {
  test.setTimeout(120_000);
  await openPhone((await pairingUrl()).href);
  await studio.page.keyboard.press('Control+4');
  await studio.page.getByRole('button', { name: /^Make a scene from/ }).click();
  await studio.page.getByRole('button', { name: 'Cut', exact: true }).click();
  await expect((await waitForOutput(studio.app)).getByTestId('camera-picture')).toHaveAttribute('data-status', 'live', { timeout: 15_000 });
  await measure('Wi-Fi');
});
test('the phone has its own channel in the mixer', async () => {
  const { page, app } = studio;
  await page.getByRole('navigation').getByText('Audio', { exact: true }).click();
  const strip = page.getByRole('region', { name: (await channel()).name });
  await expect(strip).toContainText('Phone');
  await expect.poll(() => engineWindow(app) !== undefined).toBe(true);
  await strip.getByRole('button', { name: 'Only when on screen' }).click();
  await expect.poll(async () => (await channel()).whenShown).toBe(true);
  expect((await record(4000)).rms).toBeGreaterThan(0.05); // its scene is on air
  await send({ type: 'CLEAR_PROGRAM', durationMs: 0 });
  expect((await record(4000)).rms).toBeLessThan(0.001);
  await strip.getByRole('button', { name: 'Only when on screen' }).click();
  await expect.poll(async () => (await channel()).whenShown).toBe(false);
  expect((await record(4000)).rms).toBeGreaterThan(0.05);
});
test('sound timing moves the sound', async () => {
  test.setTimeout(120_000);
  const { scenes } = await db<ProductionLibrary>(studio.page, 'production.library');
  await send({ type: 'SET_PREVIEW', sceneId: scenes[0]!.id });
  await send({ type: 'TAKE', kind: 'cut', durationMs: 0 });
  await studio.page.keyboard.press('Control+5');
  await studio.page.getByLabel('Sound timing').fill('200');
  await expect.poll(async () => (await channel()).syncMs).toBe(200);
  await studio.page.waitForTimeout(1500);
  const moved = median(offsetsOf(await record(8000)));
  console.log(`With sound timing at +200 ms the picture is ${-moved} ms ahead`);
  expect(moved).toBeLessThan(-120);
  expect(moved).toBeGreaterThan(-280);
  await studio.page.getByLabel('Sound timing').fill('0');
  await expect.poll(async () => (await channel()).syncMs).toBe(0);
});
test('the microphone can be turned off on the phone, and the picture is then not held back', async () => {
  await phone.getByRole('button', { name: 'Mic on' }).click();
  await expect(card()).toContainText('SoundOff on the phone');
  await expect.poll(async () => (await phones())[0]!.heldMs).toBeNull();
  await phone.getByRole('button', { name: 'Mic off' }).click();
  await expect(card()).toContainText(/SoundOn, held/, { timeout: 10_000 });
});
test('the camera page fits a phone held either way', async () => {
  const shot = (name: string) => phone.screenshot({ path: `test-results/shots/phone-${name}.png` });
  await phone.waitForTimeout(1500);
  await shot('live');
  await phone.getByRole('button', { name: 'Settings' }).click();
  await expect(phone.getByLabel('Pictures a second')).toBeVisible();
  await phone.waitForTimeout(1200);
  await shot('settings');
  await phone.getByRole('button', { name: 'Done' }).click();
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.waitForTimeout(500);
  for (const name of ['Mic on', 'Stop', 'Flip', 'Settings']) await expect(phone.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
  await shot('live-sideways');
  await phone.getByRole('button', { name: 'Stop' }).click();
  await expect(phone.getByRole('button', { name: 'Start camera' })).toBeInViewport({ ratio: 1 });
  await shot('start-sideways');
  await phone.setViewportSize({ width: 390, height: 844 });
  await shot('start');
  await studio.page.keyboard.press('Control+5');
  await studio.page.screenshot({ path: 'test-results/shots/cameras-phone.png' });
});
test('sound and picture stay together over the cable route', async () => {
  test.setTimeout(120_000);
  await phone.close();
  await studio.page.keyboard.press('Control+5');
  await studio.page.getByRole('button', { name: 'Remove' }).click();
  await studio.page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(card()).toHaveCount(0);
  expect((await db<ProductionLibrary>(studio.page, 'production.library')).audio).toHaveLength(1);
  await openPhone(`http://localhost:${PORT + 1}/${(await pairingUrl()).hash}`);
  const { cameras } = await db<ProductionLibrary>(studio.page, 'production.library');
  const { scenes } = await db<ProductionLibrary>(studio.page, 'scenes.save', { id: null, name: 'Cable', layers: [{ id: 'a', kind: 'camera', cameraId: cameras[0]!.id, fit: 'cover', rect: { x: 0, y: 0, width: 100, height: 100 }, opacity: 1, visible: true }] });
  await send({ type: 'SET_PREVIEW', sceneId: scenes.at(-1)!.id });
  await send({ type: 'TAKE', kind: 'cut', durationMs: 0 });
  await studio.page.waitForTimeout(3000);
  await measure('Cable');
});
