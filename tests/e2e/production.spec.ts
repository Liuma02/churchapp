import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAKE_DEVICES, engineWindow, errorsIn, home, inspect, launch, moving, newDataDir, removeDataDir, search, stage, verse, wav, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
let output: Page;
test.beforeAll(async () => { studio = await launch(newDataDir(), FAKE_DEVICES); await expect(home(studio.page)).toBeVisible(); });
test.afterAll(async () => { const errors = errorsIn(studio.log); await studio.app.close(); removeDataDir(studio.dataDir); expect(errors).toEqual([]); });

const chooseFiles = (paths: string[]): Promise<void> => studio.app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); }, paths);

test('a camera is added and measured', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+5');
  await page.getByRole('button', { name: 'Add camera' }).first().click();
  await page.getByRole('menuitem').first().click();
  const card = page.getByTestId('camera-card');
  await expect(card).toContainText('Connected');
  await expect(card).toContainText('1280 × 720');
  await expect(card).toContainText(/Frame rate[1-9]\d* per second/);
  await expect(card).toContainText('Windows');
});

test('a scene is made, previewed and cut to the output', async () => {
  const { app, page } = studio;
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: /^Make a scene from/ }).click();
  await expect(page.getByRole('region', { name: 'Preview' }).getByTestId('camera-picture')).toHaveAttribute('data-status', 'live');
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  output = await waitForOutput(app);
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'live');
  expect(await moving(output)).toBe(true);
  await expect(page.getByTestId('live-status')).toHaveText('Live');
});

test('scripture is shown over the camera and can be resized and placed', async () => {
  const { page } = studio;
  await page.getByRole('radio', { name: 'Over the picture' }).click();
  await search(page, 'John 3:16');
  await expect(verse(page, 16)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(stage(output)).toContainText('For God so loved the world');
  await expect(output.getByTestId('camera-picture')).toHaveCount(1);
  const share = (): Promise<number> => output.getByTestId('scripture-area').evaluate((e) => e.getBoundingClientRect().height / innerHeight);
  expect(await share()).toBeCloseTo(0.34, 1);
  const size = (): Promise<number> => stage(output).evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  const before = await size();
  await page.getByRole('button', { name: 'Smaller scripture' }).click({ clickCount: 4, delay: 60 });
  await expect(page.getByTestId('scripture-scale')).not.toHaveText('100%');
  await expect.poll(size).toBeLessThan(before);
  await page.getByTestId('scripture-scale').click();
  await expect.poll(size).toBeCloseTo(before, 0);
});

test('graphics go on and off the output', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+6');
  await page.getByRole('button', { name: 'Lower third' }).click();
  await page.getByLabel('Text', { exact: true }).fill('Pastor Ruth');
  await page.getByRole('button', { name: 'Show on output' }).click();
  await expect(output.getByTestId('graphic')).toContainText('Pastor Ruth');
  await page.getByLabel('Text', { exact: true }).fill('Ruth Mokoena');
  await expect(output.getByTestId('graphic')).toContainText('Ruth Mokoena');
  await page.getByLabel('Position').selectOption('custom');
  await page.getByLabel('Width').fill('80');
  await expect.poll(() => output.getByTestId('graphic').evaluate((e) => Math.round((e.getBoundingClientRect().width / innerWidth) * 100))).toBe(80);
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(output.getByTestId('graphic')).toHaveCount(0);
});

test('custom HTML is drawn without running its scripts', async () => {
  const { page } = studio;
  await page.getByRole('button', { name: 'New graphic' }).click();
  await page.getByRole('menuitem', { name: 'Custom HTML' }).click();
  await page.getByRole('textbox', { name: 'HTML and CSS' }).fill('<b id="t">Plain</b><script>document.getElementById("t").textContent = "Ran"</script><img src="https://example.com/x.png">');
  await page.getByRole('button', { name: 'Show on output' }).click();
  await expect(output.getByTestId('graphic')).toBeVisible();
  await expect(output.frameLocator('iframe').locator('#t')).toHaveText('Plain');
  await page.getByRole('button', { name: 'Hide', exact: true }).click();
  studio.log.splice(0, studio.log.length, ...studio.log.filter((l) => !/Blocked script execution|example\.com|Content Security Policy/.test(l)));
});

test('the programme is recorded with sound and plays back', async () => {
  test.setTimeout(120_000);
  const { app, page, dataDir } = studio;
  const tone = join(dataDir, 'Tone.wav');
  writeFileSync(tone, wav(8));
  await chooseFiles([tone]);
  await page.keyboard.press('Control+9');
  await page.getByRole('button', { name: 'Add files' }).first().click();
  await expect(page.getByTestId('media-item')).toContainText('0:08');
  // Adds the sound to the live scene as a layer.
  await page.keyboard.press('Control+4');
  await page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name: /fake|Live/i }).first().click();
  await page.getByRole('button', { name: 'Edit scene' }).click();
  await page.getByRole('button', { name: 'Add layer' }).click();
  await page.getByRole('menuitem', { name: 'Tone' }).click();
  await page.getByRole('checkbox', { name: 'Play again from the start at the end' }).check();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByTestId('recording-status')).toContainText('Recording', { timeout: 20_000 });
  await page.waitForTimeout(6000);
  expect(engineWindow(app)).toBeDefined();
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByTestId('recording-status')).toHaveText('Not recording', { timeout: 20_000 });
  await page.keyboard.press('Control+8');
  const player = page.getByTestId('recording-player');
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
  const { data: [recording] } = await page.evaluate(() => window.studio.db('recordings.list', undefined)) as { data: Array<{ path: string; status: string; durationMs: number }> };
  expect(recording!.status).toBe('complete');
  const facts = await inspect(page, recording!.path);
  console.log('Recording', JSON.stringify({ ...facts, flashes: undefined, beeps: undefined }));
  expect(facts).toMatchObject({ width: 1280, height: 720 });
  expect(facts.duration).toBeGreaterThan(5);
  expect(facts.duration).toBeLessThan(9);
  expect(Math.abs(facts.duration - facts.soundSeconds)).toBeLessThan(0.5);
  expect(facts.rms).toBeGreaterThan(0.05);
  expect(facts.framesPerSecond).toBeGreaterThan(10);
});
