import type { ProductionCommand, ProductionLibrary, ProductionState, Recording } from '@studio/shared';
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_DEVICES, chooseFiles, db, engineWindow, flashAndBeep, home, inspect, launch, median, newDataDir, offsetsOf, removeDataDir, type Studio } from './helpers';

const send = (page: Page, command: ProductionCommand): Promise<unknown> => page.evaluate((c) => window.studio.production.send(c), command);
const state = (page: Page): Promise<ProductionState> => page.evaluate(() => window.studio.production.state());
const until = (page: Page, status: string) => expect.poll(async () => (await state(page)).recording.status, { timeout: 25_000 }).toBe(status);
const layer = (extra: object): object => ({ id: 'a', rect: { x: 0, y: 0, width: 100, height: 100 }, opacity: 1, visible: true, ...extra });

test.describe('recording', () => {
  test.describe.configure({ mode: 'serial' });
  let studio: Studio;
  test.beforeAll(async () => { studio = await launch(newDataDir(), FAKE_DEVICES); await expect(home(studio.page)).toBeVisible(); });
  test.afterAll(async () => { await studio.app.close(); removeDataDir(studio.dataDir); });

  test('picture and sound stay together', async () => {
    test.setTimeout(150_000);
    const { app, page, dataDir } = studio;
    const film = join(dataDir, 'Film.mp4');
    writeFileSync(film, await flashAndBeep(page, 8));
    await chooseFiles(app, [film]);
    await page.evaluate(() => window.studio.production.importMedia());
    await expect.poll(async () => (await db<ProductionLibrary>(page, 'production.library')).media[0]?.playable).toBe(true);
    const { media } = await db<ProductionLibrary>(page, 'production.library');
    const { scenes } = await db<ProductionLibrary>(page, 'scenes.save', { id: null, name: 'Film', layers: [layer({ kind: 'media', mediaId: media[0]!.id, fit: 'cover', loop: false, sound: true })] });
    await send(page, { type: 'START_RECORDING' });
    await until(page, 'on');
    await send(page, { type: 'SET_PREVIEW', sceneId: scenes[0]!.id });
    await page.waitForTimeout(2000);
    await send(page, { type: 'TAKE', kind: 'cut', durationMs: 0 });
    await page.waitForTimeout(9000);
    await send(page, { type: 'STOP_RECORDING' });
    await until(page, 'off');
    const [recording] = await db<Recording[]>(page, 'recordings.list');
    // The test film has an offset of its own, so what counts is how much the application adds.
    const made = median(offsetsOf(await inspect(page, film)));
    const facts = await inspect(page, recording!.path);
    const added = offsetsOf(facts).map((o) => o - made);
    console.log(`Picture after sound, ms: ${added.join(', ')}; ${facts.framesPerSecond.toFixed(1)} frames per second; sound level ${facts.rms.toFixed(3)}`);
    expect(added.length).toBeGreaterThanOrEqual(6);
    expect(Math.abs(median(added))).toBeLessThan(100);
  });

  test('a recording survives the engine failing', async () => {
    test.setTimeout(90_000);
    const { app, page } = studio;
    await send(page, { type: 'START_RECORDING' });
    await until(page, 'on');
    await page.waitForTimeout(5000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('engine.html'))!.webContents.forcefullyCrashRenderer());
    await until(page, 'error');
    const [recording] = await db<Recording[]>(page, 'recordings.list');
    expect(recording!.status).toBe('interrupted');
    expect(statSync(recording!.path).size).toBeGreaterThan(20_000);
    const facts = await inspect(page, recording!.path);
    console.log(`Kept ${facts.duration.toFixed(1)} s of about 5 s`);
    expect(facts.duration).toBeGreaterThan(2);
    await send(page, { type: 'START_RECORDING' });
    await until(page, 'on');
    await page.waitForTimeout(1500);
    await send(page, { type: 'STOP_RECORDING' });
    await until(page, 'off');
  });

  test('the engine closes when nothing needs it', async () => {
    const { app, page } = studio;
    await send(page, { type: 'CLEAR_PROGRAM', durationMs: 0 });
    await expect.poll(() => engineWindow(app) === undefined, { timeout: 12_000 }).toBe(true);
  });

  test('closing the application finishes the recording first', async () => {
    const dir = newDataDir();
    const first = await launch(dir, FAKE_DEVICES);
    await expect(home(first.page)).toBeVisible();
    await send(first.page, { type: 'START_RECORDING' });
    await until(first.page, 'on');
    await first.page.waitForTimeout(3000);
    await first.app.close();
    const again = await launch(dir, FAKE_DEVICES);
    await expect(home(again.page)).toBeVisible();
    const [recording] = await db<Recording[]>(again.page, 'recordings.list');
    expect(recording).toMatchObject({ status: 'complete' });
    expect((await inspect(again.page, recording!.path)).duration).toBeGreaterThan(2);
    await again.app.close();
    removeDataDir(dir);
  });
});

const hasObsCamera = (): boolean => { try { execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Classes\\CLSID\\{A3FCE0F5-3493-419F-958A-ABA1250EC20B}'], { stdio: 'ignore' }); return true; } catch { return false; } };
test('other programs receive the picture through the virtual camera', async () => {
  test.skip(!hasObsCamera(), 'needs the OBS virtual camera driver');
  // Real devices are listed here, but only the virtual camera is opened.
  const studio = await launch(newDataDir());
  const { app, page } = studio;
  await expect(home(page)).toBeVisible();
  const { scenes } = await db<ProductionLibrary>(page, 'scenes.save', { id: null, name: 'Green', layers: [layer({ kind: 'colour', colour: '#20a040' })] });
  await send(page, { type: 'SET_PREVIEW', sceneId: scenes[0]!.id });
  await send(page, { type: 'TAKE', kind: 'cut', durationMs: 0 });
  await send(page, { type: 'START_VIRTUAL_CAMERA' });
  expect((await state(page)).virtualCamera).toMatchObject({ status: 'on' });
  const seen = await page.evaluate(async () => {
    const device = (await navigator.mediaDevices.enumerateDevices()).find((d) => d.label.startsWith('OBS Virtual Camera'))!;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: device.deviceId } } });
    const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true });
    await video.play();
    await new Promise((r) => setTimeout(r, 2500));
    const context = Object.assign(document.createElement('canvas'), { width: 16, height: 9 }).getContext('2d')!;
    context.drawImage(video, 0, 0, 16, 9);
    const colour = [...context.getImageData(8, 4, 1, 1).data.slice(0, 3)];
    const size = [video.videoWidth, video.videoHeight];
    stream.getTracks().forEach((t) => t.stop());
    return { colour, size };
  });
  console.log('Virtual camera shows', JSON.stringify(seen));
  expect(seen.colour[1]).toBeGreaterThan(seen.colour[0]! + 60);
  expect(seen.size[0]! / seen.size[1]!).toBeCloseTo(16 / 9, 1);
  await send(page, { type: 'STOP_VIRTUAL_CAMERA' });
  expect((await state(page)).virtualCamera.status).toBe('off');
  await app.close();
  removeDataDir(studio.dataDir);
});
