import { expect, test, type Page } from '@playwright/test';
import { home, launch, newDataDir, outputPage, removeDataDir, search, stage, verse, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
let output: Page;
test.beforeAll(async () => { studio = await launch(newDataDir()); await expect(home(studio.page)).toBeVisible(); });
test.afterAll(async () => { await studio.app.close(); removeDataDir(studio.dataDir); });

test('projecting a verse creates a separate output window', async () => {
  const { app, page } = studio;
  expect(outputPage(app)).toBeUndefined();
  await search(page, 'John 3:16');
  await expect(verse(page, 16)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  output = await waitForOutput(app);
  await expect(stage(output)).toContainText('For God so loved the world');
  await expect(page.getByTestId('live-status')).toHaveText('Live');
  await expect(page.getByTestId('live-reference')).toHaveText('John 3:16');
});

test('the output has no controls and no Node.js or application access', async () => {
  await expect(output.locator('button, input, select, a, nav')).toHaveCount(0);
  expect(await output.evaluate(() => { const g = globalThis as Record<string, unknown>; return [typeof g.require, typeof g.process, typeof g.studio, Object.keys(g.studioOutput as object).sort()]; }))
    .toEqual(['undefined', 'undefined', 'undefined', ['onFrame', 'ready']]);
});

test('next, previous and clear act at once', async () => {
  const { page } = studio;
  await page.keyboard.press('PageDown');
  await expect(stage(output)).toContainText('For God sent not his Son');
  await page.keyboard.press('PageUp');
  await expect(stage(output)).toContainText('For God so loved the world');
  // Keys pressed on the output window itself are handled by the main process.
  await studio.app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('Output'))!.webContents;
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Right' });
  });
  await expect(page.getByTestId('live-reference')).toHaveText('John 3:17');
  await page.keyboard.press('F8');
  await expect(stage(output)).toHaveCount(0);
  await expect(page.getByTestId('live-status')).toHaveText('Output clear');
  await page.keyboard.press('PageDown');
  await expect(stage(output)).toContainText('He that believeth on him is not condemned');
});

test('the output changes within a tenth of a second', async () => {
  const { page } = studio;
  await output.evaluate(() => {
    const g = globalThis as Record<string, unknown>;
    g.changes = [];
    new MutationObserver(() => (g.changes as number[]).push(Date.now())).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const times: number[] = [];
  for (let i = 0; i < 10; i += 1) {
    const sent = await page.evaluate((type) => { const t = Date.now(); void window.studio.output.send({ type }); return t; }, i % 2 ? 'PREVIOUS_SLIDE' as const : 'NEXT_SLIDE' as const);
    await output.waitForTimeout(150);
    times.push(await output.evaluate((from) => ((globalThis as Record<string, unknown>).changes as number[]).find((t) => t >= from)! - from, sent));
  }
  times.sort((a, b) => a - b);
  console.log(`Command to changed output page, ms: median ${times[5]}, slowest ${times[9]}`);
  expect(times[5]).toBeLessThan(100);
});

test('long passages are paged and fit inside the safe margins', async () => {
  const { page } = studio;
  await search(page, 'Esther 8:9');
  await expect(verse(page, 9)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(stage(output)).toContainText('Then were the king’s scribes called');
  await expect.poll(() => stage(output).evaluate((e) => e.scrollHeight <= e.parentElement!.clientHeight + 1)).toBe(true);
  await search(page, 'Psalm 23');
  await expect(page.locator('#scripture-reader [aria-selected="true"]')).toHaveCount(6);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('live-reference')).toHaveText('Psalm 23:1-4');
  await expect(stage(output)).toContainText('Psalm 23:1-4');
});

test('a crashed output is rebuilt with the same slide', async () => {
  const { app, page } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('Output'))!.webContents.forcefullyCrashRenderer());
  await expect.poll(async () => { const o = outputPage(app); return o && o !== output ? stage(o).textContent({ timeout: 500 }).catch(() => null) : null; }, { timeout: 15_000 }).toContain('Psalm 23:1-4');
  output = outputPage(app)!;
  await expect(page.getByTestId('live-status')).toHaveText('Live');
});

test('a closed output is reported and opens again on the next projection', async () => {
  const { app, page } = studio;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('Output'))!.close());
  await expect(page.getByTestId('live-status')).toHaveText('Output closed');
  await page.keyboard.press('Control+Enter');
  output = await waitForOutput(app);
  await expect(stage(output)).toContainText('The LORD is my shepherd');
});

test('the output fills the chosen display', async () => {
  const { app, page } = studio;
  const displays = await page.evaluate(() => window.studio.system.displays());
  const external = displays.find((d) => !d.primary);
  test.skip(!external, 'needs a second display');
  await page.keyboard.press('Control+,');
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Output' }).click();
  await page.getByLabel('Output display').selectOption(String(external!.id));
  await page.getByRole('radio', { name: 'Full screen' }).click();
  await expect.poll(() => app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('Output'))!;
    const d = screen.getDisplayMatching(w.getBounds());
    return { fullScreen: w.isFullScreen(), external: d.id !== screen.getPrimaryDisplay().id, covers: JSON.stringify(w.getBounds()) === JSON.stringify(d.bounds) };
  })).toEqual({ fullScreen: true, external: true, covers: true });
  await page.getByRole('radio', { name: 'Window' }).click();
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('Output'))!.isFullScreen())).toBe(false);
});
