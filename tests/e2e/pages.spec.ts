import { expect, test, type Page } from '@playwright/test';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { FAKE_DEVICES, chooseFiles, errorsIn, home, launch, newDataDir, removeDataDir, search, stage, verse, wav, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
let output: Page;
test.beforeAll(async () => { studio = await launch(newDataDir(), FAKE_DEVICES); await expect(home(studio.page)).toBeVisible(); });
test.afterAll(async () => { const errors = errorsIn(studio.log); await studio.app.close(); removeDataDir(studio.dataDir); expect(errors).toEqual([]); });

/** A plain blue PNG. */
function png(width: number, height: number): Buffer {
  const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(8 + body.length); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), 4 + body.length); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, i) => [20, 60, 200][i % 3]!)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const fontSize = (page: Page): Promise<number> => stage(page).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
const section = (name: string) => studio.page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name });
const library = () => readdirSync(join(studio.dataDir, 'media'));

test('files are added, checked, renamed and deleted in the media library', async () => {
  const { app, page, dataDir } = studio;
  const files = { picture: join(dataDir, 'Blue hills.png'), sound: join(dataDir, 'Bell.wav'), broken: join(dataDir, 'Broken.mp4') };
  writeFileSync(files.picture, png(640, 360)); writeFileSync(files.sound, wav(3)); writeFileSync(files.broken, 'this is not a video');
  await chooseFiles(app, Object.values(files));
  await page.keyboard.press('Control+9');
  await page.getByRole('button', { name: 'Add files' }).first().click();
  const item = (name: string) => page.getByTestId('media-item').filter({ hasText: name });
  await expect(item('Blue hills')).toContainText('640 × 360');
  await expect(item('Bell')).toContainText('0:03');
  await expect(item('Broken')).toContainText('Cannot be played');
  await page.getByRole('radio', { name: 'Images' }).click();
  await expect(page.getByTestId('media-item')).toHaveCount(1);
  await page.getByRole('radio', { name: 'All' }).click();
  expect(library()).toHaveLength(3);
  await item('Broken').click();
  await page.getByRole('complementary', { name: 'Selected file' }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('media-item')).toHaveCount(2);
  await expect.poll(() => library().length).toBe(2);
  expect(existsSync(files.broken)).toBe(true); // the original is not touched
  studio.log.splice(0, studio.log.length, ...studio.log.filter((l) => !/DEMUXER|MEDIA_ERR|Failed to load resource|ffmpeg|demuxer/i.test(l)));
});

test('scripture size is changed for the whole output', async () => {
  const { app, page } = studio;
  await search(page, 'John 11:35');
  await expect(verse(page, 35)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  output = await waitForOutput(app);
  await expect(stage(output)).toContainText('Jesus wept.');
  const before = await fontSize(output);
  await page.keyboard.press('Control+,');
  await section('Scripture size').click();
  await page.getByRole('slider', { name: 'Scripture size' }).fill('150');
  await expect.poll(() => fontSize(output)).toBeCloseTo(before * 1.5, 0);
  await expect(page.getByTestId('scripture-scale')).toHaveText('150%');
  await page.getByRole('slider', { name: 'Scripture size' }).fill('100');
  await expect.poll(() => fontSize(output)).toBeCloseTo(before, 0);
});

test('book name, verse text and numbers are sized separately on the output', async () => {
  const { page } = studio;
  await search(page, '1 Corinthians 13:4-5');
  await expect(verse(page, 4)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(output.getByTestId('stage-book')).toHaveText('1 Corinthians');
  await expect(output.getByTestId('stage-numbers')).toHaveText('13:4-5 KJV');
  await page.keyboard.press('Control+,');
  await section('Scripture size').click();
  // A small overall size, so nothing has to shrink to fit.
  await page.getByRole('slider', { name: 'Scripture size' }).fill('50');
  const sizes = (): Promise<number[]> => output.evaluate(() => ['stage-book', 'stage-verses', 'stage-numbers', 'stage-verse-number'].map((id) => parseFloat(getComputedStyle(document.querySelector(`[data-testid="${id}"]`)!).fontSize)));
  const ratios = (base: number[]) => async (): Promise<number[]> => (await sizes()).map((n, i) => Math.round((n / base[i]!) * 100) / 100);
  await expect.poll(async () => (await sizes())[1]).toBeLessThan(60);
  await page.waitForTimeout(300);
  const base = await sizes();
  await page.getByRole('slider', { name: 'Book name' }).fill('200');
  await expect.poll(ratios(base)).toEqual([2, 1, 1, 1]);
  await page.getByRole('slider', { name: 'Numbers' }).fill('150');
  await expect.poll(ratios(base)).toEqual([2, 1, 1.5, 1.5]);
  await page.getByRole('slider', { name: 'Verse text' }).fill('120');
  await expect.poll(ratios(base)).toEqual([2, 1.2, 1.5, 1.5]);
  await output.screenshot({ path: 'test-results/sizes-output.png' });
  await page.getByTestId('size-preview').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/sizes-settings.png' });
  await page.getByRole('button', { name: 'Reset these three' }).click();
  await expect.poll(ratios(base)).toEqual([1, 1, 1, 1]);
  await page.getByRole('slider', { name: 'Scripture size' }).fill('100');
});

test('a theme of your own changes size, place, background, box and design on the output', async () => {
  const { page } = studio;
  await section('Themes').click();
  await page.getByRole('button', { name: /Classic Church/ }).click();
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.getByLabel('Theme name').fill('Harvest');
  await page.getByLabel('Design', { exact: true }).selectOption('frame');
  await page.getByLabel('Background picture').selectOption({ label: 'Blue hills' });
  await page.getByRole('checkbox', { name: 'Show a box' }).check();
  await page.getByLabel('Capitals').selectOption('upper');
  await page.getByLabel('Text colour').fill('#ffee00');
  // Drag the outline by its lower right corner to half the picture.
  const editor = page.getByTestId('theme-preview').getByTestId('rect-editor');
  await editor.scrollIntoViewIfNeeded();
  await editor.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const box = (await editor.boundingBox())!;
  await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const changed = (await editor.boundingBox())!;
  expect(changed.width / box.width).toBeCloseTo(0.5, 1);
  expect(changed.height / box.height).toBeCloseTo(0.5, 1);
  await page.screenshot({ path: 'test-results/shots/themes.png' });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('button', { name: 'Use as default' }).click();

  await search(page, 'Psalm 23:1');
  await expect(verse(page, 1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(stage(output)).toContainText(/shepherd/i);
  await expect(stage(output)).toHaveCSS('color', 'rgb(255, 238, 0)');
  const area = await output.getByTestId('scripture-area').evaluate((e) => { const r = e.getBoundingClientRect(); return [r.width / innerWidth, r.height / innerHeight]; });
  expect(area[0]).toBeCloseTo(0.5, 1);
  expect(area[1]).toBeCloseTo(0.5, 1);
  await expect.poll(() => output.evaluate(() => [...document.images].some((i) => i.src.startsWith('studio-media:') && i.naturalWidth === 640))).toBe(true);
  await output.screenshot({ path: 'test-results/shots/output-theme.png' });
});

test('the mixer changes levels, mutes and removes inputs', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+7');
  await page.getByRole('button', { name: 'Add input' }).click();
  await page.getByRole('menuitem').first().click();
  const { data } = await page.evaluate(() => window.studio.db('production.library', undefined)) as { data: { audio: Array<{ id: number; kind: string; name: string }> } };
  const input = data.audio.find((a) => a.kind === 'input')!;
  const strip = page.getByRole('region', { name: input.name });
  // The loudest level in a second and a half: the test microphone beeps once a second.
  const loudest = (which: number | 'master'): Promise<number> => page.evaluate((id) => new Promise<number>((resolve) => {
    let top = -90;
    const off = window.studio.production.onLevels((l) => { top = Math.max(top, id === 'master' ? l.master.peak : (l.channels[id as number]?.peak ?? -90)); });
    setTimeout(() => { off(); resolve(top); }, 1500);
  }), which);
  await expect.poll(() => loudest(input.id), { timeout: 20_000 }).toBeGreaterThan(-40);
  const normal = await loudest('master');
  await strip.getByRole('slider').fill('-20');
  await page.waitForTimeout(500);
  const quieter = await loudest('master');
  console.log(`Master peak ${normal.toFixed(1)} dB with the fader at 0, ${quieter.toFixed(1)} dB at -20`);
  expect(quieter - normal).toBeGreaterThan(-24);
  expect(quieter - normal).toBeLessThan(-16);
  await expect(strip.getByRole('button', { name: 'Remove' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: 'test-results/shots/audio.png' });
  await strip.getByRole('button', { name: 'Mute' }).click();
  await page.waitForTimeout(500);
  expect(await loudest('master')).toBeLessThan(-65);
  await strip.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(strip).toHaveCount(0);
});

test('every page is drawn', async () => {
  const { page } = studio;
  for (const [key, name] of [['1', 'home'], ['4', 'production'], ['5', 'cameras'], ['6', 'graphics'], ['8', 'recordings'], ['9', 'media']] as const) {
    await page.keyboard.press(`Control+${key}`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `test-results/shots/${name}.png` });
  }
});
