import type { PhonesState, ProductionLibrary } from '@studio/shared';
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { connect } from 'node:net';
import { FAKE_DEVICES, db, home, launch, moving, newDataDir, removeDataDir, waitForOutput, type Studio } from './helpers';

// A second browser on this computer plays the phone, over the real server, encryption, WebRTC and cable protocol.
// It is not a phone: real iPhone and Android hardware still has to be tried.
const PORT = 47900;
const HOST = '127.0.0.2'; // a loopback address that the page does not take for the cable
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; SM-F741B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
let browser: Browser;
let android: BrowserContext;
let phone: Page;
const phones = (): Promise<PhonesState> => studio.page.evaluate(() => window.studio.phones.state());
const listening = (host: string, port: number): Promise<boolean> => new Promise((resolve) => { const s = connect({ host, port }, () => { s.destroy(); resolve(true); }); s.on('error', () => resolve(false)); });
const newPhone = (userAgent: string): Promise<BrowserContext> => browser.newContext({ ignoreHTTPSErrors: true, userAgent, viewport: { width: 390, height: 844 }, permissions: ['camera'] });
const card = (name: string) => studio.page.getByRole('article', { name });
async function pairingUrl(): Promise<string> {
  await studio.page.getByRole('button', { name: 'Pair a phone' }).click();
  return (await studio.page.getByTestId('pairing-code').getAttribute('data-url'))!.replace(/\/\/[\d.]+:/, `//${HOST}:`);
}

test.beforeAll(async () => {
  studio = await launch(newDataDir(), FAKE_DEVICES, { PRODUCTION_STUDIO_PHONE_PORT: String(PORT), PRODUCTION_STUDIO_PHONE_HOST: HOST });
  await expect(home(studio.page)).toBeVisible();
  browser = await chromium.launch({ channel: 'msedge', args: ['--use-fake-device-for-media-stream=device-count=3', '--use-fake-ui-for-media-stream'] });
});
test.afterAll(async () => { await browser.close(); await studio.app.close(); removeDataDir(studio.dataDir); });

test('nothing listens until phone cameras are turned on', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+5');
  expect(await listening(HOST, PORT)).toBe(false);
  await page.getByRole('checkbox', { name: 'Off' }).check();
  await expect(page.getByRole('button', { name: 'Pair a phone' })).toBeEnabled();
  expect(await listening(HOST, PORT)).toBe(true);
});

test('a phone pairs with the code and its picture arrives', async () => {
  android = await newPhone(ANDROID);
  phone = await android.newPage();
  phone.on('console', (m) => { if (m.type() === 'error') console.log('phone:', m.text()); });
  await phone.goto(await pairingUrl());
  expect(phone.url()).not.toContain('t='); // the code is taken out of the address at once
  await expect(phone.getByLabel('Name for this phone')).toHaveValue('SM-F741B');
  await phone.getByRole('button', { name: 'Start camera' }).click();
  await expect(phone.locator('#status')).toContainText('Live to', { timeout: 20_000 });
  const c = card('SM-F741B');
  await expect(c).toContainText('Android, browser');
  await expect(c).toContainText('Wi-Fi (WebRTC)');
  await expect(c).toContainText('StatusConnected');
  await expect(c).toContainText(/Picture1280 × 720/);
  await expect(c).toContainText(/Frame rate[1-9]\d* per second/);
  await expect(c).toContainText(/LatencyAbout \d+ ms/);
  await expect(c).toContainText(/Signal(Good|Fair)/);
  await expect(c.getByLabel('Lens').locator('option')).toHaveCount(3);
  const [measured] = (await phones()).phones;
  console.log(`Simulated phone over WebRTC: ${measured!.width}x${measured!.height}, ${measured!.frameRate} fps, ${measured!.bitrateKbps} kbit/s, about ${measured!.latencyMs} ms, ${measured!.quality}`);
});

test('its size and lens are chosen on the computer', async () => {
  const c = card('SM-F741B');
  await c.getByLabel('Resolution').selectOption('640x480');
  await expect(c).toContainText(/Picture640 × 480/, { timeout: 15_000 });
  const lens = c.getByLabel('Lens');
  const values = await lens.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  await lens.selectOption(values[2]!); // the second test camera is a depth sensor, which has no ordinary picture
  await expect.poll(async () => (await phones()).phones[0]!.cameraId, { timeout: 15_000 }).toBe(values[2]);
  await c.getByLabel('Resolution').selectOption('1280x720');
  await expect(c).toContainText(/Picture1280 × 720/, { timeout: 15_000 });
});

test('it goes live like any other camera', async () => {
  const { app, page } = studio;
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: 'Make a scene from SM-F741B' }).click();
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  const output = await waitForOutput(app);
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'live', { timeout: 15_000 });
  await expect.poll(() => output.getByTestId('camera-picture').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(1280);
  expect(await moving(output)).toBe(true);
});

test('after the signal is lost it comes back without pairing again', async () => {
  const { app, page } = studio;
  await phone.close();
  await page.keyboard.press('Control+5');
  await expect(card('SM-F741B')).toContainText(/Status(Reconnecting|Not connected)/, { timeout: 20_000 });
  const output = await waitForOutput(app);
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'lost');
  phone = await android.newPage();
  await phone.goto(`https://${HOST}:${PORT}/`);
  await phone.getByRole('button', { name: 'Start camera' }).click();
  await expect(card('SM-F741B')).toContainText('StatusConnected', { timeout: 20_000 });
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'live', { timeout: 15_000 });
  expect(await moving(output)).toBe(true);
});

test('it reconnects by itself when the receiver fails', async () => {
  const { app } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('receiver.html'))!.webContents.forcefullyCrashRenderer());
  await expect.poll(async () => (await phones()).phones[0]!.status, { timeout: 5_000 }).not.toBe('connected');
  const began = Date.now();
  await expect(card('SM-F741B')).toContainText('StatusConnected', { timeout: 40_000 });
  console.log(`Reconnected by itself after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  const output = await waitForOutput(app);
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'live', { timeout: 15_000 });
  expect(await moving(output)).toBe(true);
});

test('two phones work at once', async () => {
  const iphone = await newPhone(IPHONE);
  const second = await iphone.newPage();
  await second.goto(await pairingUrl());
  await second.getByRole('button', { name: 'Start camera' }).click();
  await expect(card('iPhone')).toContainText('iPhone or iPad, browser', { timeout: 20_000 });
  await expect(card('iPhone')).toContainText('StatusConnected');
  await expect(card('SM-F741B')).toContainText('StatusConnected');
  await expect(card('iPhone')).toContainText(/Frame rate[1-9]/);
  await studio.page.waitForTimeout(4000);
  console.log('Both at once:', (await phones()).phones.map((p) => `${p.name} ${p.width}x${p.height} ${p.frameRate} fps ${p.quality}`).join('; '));
  await card('iPhone').getByRole('button', { name: 'Remove' }).click();
  await studio.page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(card('iPhone')).toHaveCount(0);
  await expect(second.locator('#message')).toContainText('removed on the computer', { timeout: 15_000 });
  expect((await db<ProductionLibrary>(studio.page, 'production.library')).cameras).toHaveLength(1);
  await iphone.close();
});

test('the cable route carries video through this computer only', async () => {
  await android.close();
  android = await newPhone(ANDROID);
  phone = await android.newPage();
  // Without a phone, the address that adb would open on it is opened here instead.
  const url = new URL(await pairingUrl());
  await phone.goto(`http://localhost:${PORT + 1}/${url.hash}`);
  await phone.getByLabel('Name for this phone').fill('Cable phone');
  await phone.getByRole('button', { name: 'Start camera' }).click();
  const c = card('Cable phone');
  await expect(c).toContainText('USB cable', { timeout: 20_000 });
  await expect(c).toContainText('StatusConnected');
  await expect(c).toContainText(/Frame rate[1-9]/);
  await expect(c).toContainText(/LatencyAbout \d+ ms/);
  await expect.poll(() => c.locator('video').evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 15_000 }).toBe(1280);
  const measured = (await phones()).phones.find((p) => p.name === 'Cable phone')!;
  console.log(`Simulated phone over the cable route: ${measured.width}x${measured.height}, ${measured.frameRate} fps, about ${measured.latencyMs} ms`);
});

test('turning phone cameras off closes the ports', async () => {
  await studio.page.getByRole('checkbox', { name: 'On', exact: true }).uncheck();
  await expect.poll(() => listening(HOST, PORT)).toBe(false);
  expect(await listening('127.0.0.1', PORT + 1)).toBe(false);
});
