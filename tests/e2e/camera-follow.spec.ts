import { expect, test, type Page } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorsIn, home, launch, newDataDir, removeDataDir, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
test.afterAll(async () => { const errors = errorsIn(studio.log); await studio.app.close(); removeDataDir(studio.dataDir); expect(errors).toEqual([]); expect(studio.log.filter((l) => l.includes('[network]'))).toEqual([]); });

const SECONDS = 12;
/** A film for the test camera: someone in red walks to and fro, and someone in blue stands still. */
async function film(page: Page, path: string): Promise<void> {
  writeFileSync(path, '');
  for (let part = 0; part < SECONDS; part += 1) {
    const frames = await page.evaluate(async ([from, all]) => {
      const canvas = new OffscreenCanvas(1280, 720);
      const g = canvas.getContext('2d')!;
      const person = (x: number, shirt: string, dark: string, hair: string, step: number): void => {
        g.save();
        g.translate(x, 210);
        const round = (cx: number, cy: number, rx: number, ry: number, fill: string | CanvasGradient): void => { g.fillStyle = fill; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill(); };
        const limb = (points: Array<[number, number]>, width: number, colour: string): void => { g.strokeStyle = colour; g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); points.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b))); g.stroke(); };
        round(0, 402, 70, 9, '#0005');
        for (const side of [-1, 1]) { limb([[side * 16, 215], [side * (18 + step * side * 6), 300], [side * 20 + step * 14 * side, 385]], 34, '#23262e'); round(side * 24 + step * 14 * side, 396, 22, 10, '#15110f'); }
        for (const side of [-1, 1]) { limb([[side * 44, 90], [side * 62, 150], [side * 56 + step * 8, 205]], 24, dark); round(side * 56 + step * 8, 218, 11, 14, '#c98f6b'); }
        const cloth = g.createLinearGradient(-55, 0, 55, 0);
        cloth.addColorStop(0, dark); cloth.addColorStop(0.4, shirt); cloth.addColorStop(1, dark);
        g.fillStyle = cloth;
        g.beginPath(); g.moveTo(-22, 66); g.quadraticCurveTo(-56, 72, -55, 100); g.lineTo(-40, 225); g.lineTo(40, 225); g.lineTo(55, 100); g.quadraticCurveTo(56, 72, 22, 66); g.closePath(); g.fill();
        limb([[0, 50], [0, 68]], 24, '#b87f5d');
        const skin = g.createRadialGradient(-6, 22, 4, 0, 28, 40);
        skin.addColorStop(0, '#e6b491'); skin.addColorStop(1, '#b67d5b');
        round(0, 28, 25, 32, skin);
        g.fillStyle = hair; g.beginPath(); g.ellipse(0, 14, 27, 22, 0, Math.PI, 0); g.quadraticCurveTo(24, 8, 0, 6); g.quadraticCurveTo(-24, 8, -27, 14); g.fill();
        for (const side of [-1, 1]) { round(side * 9, 27, 4, 2.6, '#fff'); round(side * 9, 27, 2, 2.4, '#2a1a10'); limb([[side * 5, 20], [side * 14, 20]], 2, hair); }
        limb([[0, 30], [-2, 38], [2, 39]], 1.5, '#94583c'); limb([[-8, 47], [0, 49], [8, 47]], 2.5, '#94423c');
        g.restore();
      };
      const made: string[] = [];
      for (let i = 0; i < 30; i += 1) {
        const t = from! + i / 30;
        const wall = g.createLinearGradient(0, 0, 0, 720);
        wall.addColorStop(0, '#8d8778'); wall.addColorStop(0.72, '#b5ad9a'); wall.addColorStop(0.73, '#6b4a30'); wall.addColorStop(1, '#8a6444');
        g.fillStyle = wall; g.fillRect(0, 0, 1280, 720);
        person(1080, '#2f5fb0', '#1c3a70', '#3a2a1c', 0);
        person(1280 * (0.4 - 0.17 * Math.cos((2 * Math.PI * t) / all!)), '#d81e1e', '#8d1212', '#1b1410', Math.sin(t * 6));
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
        let text = '';
        for (let b = 0; b < bytes.length; b += 0x8000) text += String.fromCharCode(...bytes.subarray(b, b + 0x8000));
        made.push(btoa(text));
      }
      return made;
    }, [part, SECONDS]);
    for (const f of frames) appendFileSync(path, Buffer.from(f, 'base64'));
  }
}

/** Where the person in red is in the camera's picture, and what part of it the output shows. Read from the pixels. */
const measure = (page: Page) => page.getByTestId('camera-picture').first().evaluate((v: HTMLVideoElement) => {
  const g = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(v, 0, 0, 320, 180);
  const { data } = g.getImageData(0, 0, 320, 180);
  let [sum, count] = [0, 0];
  for (let i = 0; i < data.length; i += 4) if (data[i]! > 150 && data[i + 1]! < 60 && data[i + 2]! < 60) { sum += (i / 4) % 320; count += 1; }
  const [r, b] = [v.getBoundingClientRect(), v.parentElement!.getBoundingClientRect()];
  return { person: sum / count / 320, middle: (b.left + b.width / 2 - r.left) / r.width, zoom: r.width / b.width };
});

test('the camera follows the person who was clicked, and stops when told', async () => {
  test.setTimeout(150_000);
  const dataDir = newDataDir();
  studio = await launch(dataDir);
  await home(studio.page).waitFor();
  const path = join(dataDir, 'walk.mjpeg');
  await film(studio.page, path);
  await studio.app.close();
  studio = await launch(dataDir, ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${path}`]);
  const { app, page } = studio;
  await home(page).waitFor();
  await page.keyboard.press('Control+5');
  await page.getByRole('button', { name: 'Add camera' }).first().click();
  await page.getByRole('menuitem').first().click();
  await expect(page.getByTestId('camera-card')).toContainText('Connected');
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: /^Make a scene from/ }).click();
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  const output = await waitForOutput(app);
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'live');
  await output.waitForTimeout(500);

  const panel = page.getByRole('region', { name: 'Camera', exact: true });
  await panel.getByRole('button', { name: 'Follow a person' }).click();
  const target = panel.getByTestId('camera-target');
  await expect(target).toContainText('Click the person to follow');
  const box = (await target.boundingBox())!;
  await output.waitForTimeout(4000); // the operator looks for the person
  const { person } = await measure(output);
  await target.click({ position: { x: box.width * person, y: box.height * 0.5 } });
  await expect(panel.getByTestId('follow-status')).toHaveText('Following', { timeout: 20_000 });
  await output.waitForTimeout(2500);

  const seen: Array<Awaited<ReturnType<typeof measure>>> = [];
  for (let i = 0; i < 26; i += 1) { seen.push(await measure(output)); if (i === 10) { await output.screenshot({ path: 'test-results/follow-output.png' }); await page.screenshot({ path: 'test-results/follow-production.png' }); } await output.waitForTimeout(500); }
  console.log(seen.map((s) => `${s.person.toFixed(2)}>${s.middle.toFixed(2)}@${s.zoom.toFixed(1)}`).join(' '));
  const cpu = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => `${m.type}:${m.cpu.percentCPUUsage.toFixed(0)}%`).join(' '));
  console.log(cpu);
  expect(Math.max(...seen.map((s) => s.person)) - Math.min(...seen.map((s) => s.person))).toBeGreaterThan(0.25);
  for (const s of seen) { expect(s.zoom).toBeCloseTo(2, 1); expect(Math.abs(s.person - s.middle)).toBeLessThan(0.17); }
  await expect(panel.getByTestId('follow-status')).toHaveText('Following');

  await panel.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await measure(output)).zoom).toBeCloseTo(2.5, 1);
  await expect(panel.getByTestId('follow-status')).toHaveText('Following');
  await panel.getByRole('button', { name: 'Stop following' }).click();
  await output.waitForTimeout(600);
  const { middle } = await measure(output);
  await output.waitForTimeout(1500);
  expect((await measure(output)).middle).toBeCloseTo(middle, 3);
});
