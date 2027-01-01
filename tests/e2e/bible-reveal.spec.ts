import { expect, test, type Page } from '@playwright/test';
import { FAKE_DEVICES, db, errorsIn, home, launch, newDataDir, removeDataDir, search, stage, verse, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
let output: Page;
test.beforeAll(async () => { studio = await launch(newDataDir(), FAKE_DEVICES); await expect(home(studio.page)).toBeVisible(); });
test.afterAll(async () => { const errors = errorsIn(studio.log); await studio.app.close(); removeDataDir(studio.dataDir); expect(errors).toEqual([]); });

/** How far the book has moved: 0 is out of sight and 4.4 is open. */
const position = (page: Page): Promise<number> => page.getByTestId('reveal-book').evaluate((c: HTMLCanvasElement) => Number(c.dataset.time ?? 0));

test('a Bible opens beside scripture over a camera, and closes by itself', async () => {
  test.setTimeout(120_000);
  const { app, page } = studio;
  await page.keyboard.press('Control+5');
  await page.getByRole('button', { name: 'Add camera' }).first().click();
  await page.getByRole('menuitem').first().click();
  await expect(page.getByTestId('camera-card')).toContainText('Connected');
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: /^Make a scene from/ }).click();
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  // With one display, the output does not open by itself for a scene.
  await page.evaluate(() => window.studio.output.open());
  output = await waitForOutput(app);
  await page.getByRole('radio', { name: 'With Bible' }).click();
  await expect(output.getByTestId('bible-reveal')).toBeAttached();
  expect(await position(output)).toBe(0);

  await search(page, 'John 3:16');
  await expect(verse(page, 16)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(stage(output)).toContainText('For God so loved the world');
  await expect(output.getByTestId('bible-reveal')).toHaveAttribute('data-open', 'true', { timeout: 30_000 });
  await expect(output.getByTestId('camera-picture')).toHaveCount(1);
  await expect(output.getByTestId('reveal-band')).toHaveAttribute('data-on', 'true');
  await expect.poll(() => position(output), { timeout: 30_000 }).toBe(4.4);
  await output.screenshot({ path: 'test-results/reveal-john.png' });
  await expect(output.getByTestId('bible-reveal')).toHaveAttribute('data-open', 'false', { timeout: 30_000 });
  await expect.poll(() => position(output), { timeout: 30_000 }).toBe(0);
  await expect(output.getByTestId('reveal-band')).toHaveAttribute('data-on', 'false');
  // The scripture has gone, and the operator is told so.
  expect((await page.evaluate(() => window.studio.output.state())).live).toBe(false);
});

test('another verse changes the words without starting the book again', async () => {
  test.setTimeout(120_000);
  const { page } = studio;
  await db(page, 'settings.update', { bibleReveal: { coverColour: '#15120f', goldColour: '#e2b55a', holdSeconds: 7, keepOpen: true, speed: 2, size: 1, glow: 0.5, quality: 'light' } });
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => position(output), { timeout: 40_000 }).toBe(4.4);
  await search(page, 'Psalm 23:1');
  await expect(verse(page, 1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(stage(output)).toContainText('The LORD is my shepherd');
  expect(await position(output)).toBe(4.4);
  await page.waitForTimeout(3000);
  expect(await position(output)).toBe(4.4);
  // A long passage in another banner and font, with larger parts, stays inside the banner.
  await db(page, 'settings.update', { scriptureSizes: { bookName: 1.5, text: 1.2, numbers: 1.3 }, bibleReveal: { coverColour: '#14306e', goldColour: '#e2b55a', holdSeconds: 7, keepOpen: true, speed: 2, size: 1, glow: 0.5, quality: 'light', banner: '#123f2c', font: 'Cinzel and Cormorant' } });
  await search(page, 'Matthew 11:28-29');
  await expect(verse(page, 28)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(stage(output)).toContainText('Come unto me');
  await expect(output.getByTestId('stage-book')).toHaveText('Matthew');
  await page.waitForTimeout(2500);
  await output.screenshot({ path: 'test-results/reveal-matthew.png' });
  const [words, band] = await Promise.all([stage(output).boundingBox(), output.getByTestId('reveal-band').boundingBox()]);
  expect(words!.y).toBeGreaterThan(band!.y + band!.height * 0.08);
  expect(words!.y + words!.height).toBeLessThan(band!.y + band!.height * 0.92);
  // The longest book name there is.
  await search(page, 'Prayer of Azariah 1:29');
  await expect(page.getByTestId('chapter-title')).toContainText('Holy Children');
  await expect(verse(page, 29)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(output.getByTestId('stage-book')).toHaveText('Song of the Three Holy Children');
  await page.waitForTimeout(2500);
  await output.screenshot({ path: 'test-results/reveal-long-name.png' });
  const long = (await stage(output).boundingBox())!;
  expect(long.y).toBeGreaterThan(band!.y + band!.height * 0.08);
  expect(long.y + long.height).toBeLessThan(band!.y + band!.height * 0.92);
  // The banner takes the height it is given, at once, and the words always fit inside it.
  const picture = (await output.getByTestId('bible-reveal').boundingBox())!;
  const reveal = (await db<{ bibleReveal: Record<string, unknown> }>(page, 'settings.get')).bibleReveal;
  for (const [reference, first] of [['Matthew 11:28-29', 28], ['John 11:35', 35]] as const) {
    await search(page, reference);
    await expect(verse(page, first)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+Enter');
    for (const bannerHeight of [0.18, 0.28, 0.5]) {
      await db(page, 'settings.update', { scriptureSizes: { bookName: 1, text: 1, numbers: 1 }, bibleReveal: { ...reveal, bannerHeight } });
      await page.waitForTimeout(1500);
      const [w, b] = [(await stage(output).boundingBox())!, (await output.getByTestId('reveal-band').boundingBox())!];
      expect(b.height / picture.height).toBeCloseTo(bannerHeight, 2);
      expect(b.y + b.height).toBeCloseTo(picture.y + picture.height, 0);
      expect(w.y).toBeGreaterThan(b.y + b.height * 0.08);
      expect(w.y + w.height).toBeLessThan(b.y + b.height * 0.92);
      await output.screenshot({ path: `test-results/banner-${first}-${Math.round(bannerHeight * 100)}.png` });
    }
  }
  await page.keyboard.press('F8');
  await expect.poll(() => position(output), { timeout: 40_000 }).toBe(0);
});

test('the Bible is adjusted and tried in Settings', async () => {
  test.setTimeout(90_000);
  const { page } = studio;
  await page.keyboard.press('Control+,');
  await page.getByRole('button', { name: 'Bible animation' }).click();
  await page.getByLabel('Preset').selectOption('Royal Gold');
  await expect.poll(async () => (await db<{ bibleReveal: { coverColour: string } }>(page, 'settings.get')).bibleReveal.coverColour).toBe('#14306e');
  await page.getByRole('button', { name: 'Play preview' }).click();
  await expect(page.getByTestId('bible-preview').getByTestId('bible-reveal')).toHaveAttribute('data-open', 'true', { timeout: 40_000 });
  await expect(output.getByTestId('bible-reveal')).toHaveAttribute('data-open', 'false');
  await page.getByRole('button', { name: 'Teal banner' }).click();
  await page.getByLabel('Font', { exact: true }).selectOption('Lora');
  await page.getByLabel('Lettering').selectOption('Silver');
  await page.getByRole('slider', { name: 'Banner size' }).fill('22');
  await expect.poll(async () => (await db<{ bibleReveal: object }>(page, 'settings.get')).bibleReveal).toMatchObject({ banner: 'teal', bannerHeight: 0.22, font: 'Lora', referenceColour: '#d5dbe3', coverColour: '#14306e' });
  await page.getByRole('slider', { name: 'Banner size' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/reveal-settings.png' });
});
