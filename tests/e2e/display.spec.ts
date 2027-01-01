import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { home, launch, newDataDir, outputPage, removeDataDir, search, stage, verse, waitForOutput } from './helpers';

// Switches the second screen of this computer off and on again through Windows, so it only runs when asked for.
test.skip(!process.env.STUDIO_SWITCH_DISPLAYS, 'set STUDIO_SWITCH_DISPLAYS=1 to let this test switch the screens');
const set = (mode: '/internal' | '/extend'): void => { execFileSync('DisplaySwitch.exe', [mode]); };

test('losing the output display moves the output to a window, and it returns with the display', async () => {
  test.setTimeout(120_000);
  const dir = newDataDir();
  const { app, page } = await launch(dir);
  await expect(home(page)).toBeVisible();
  const displays = (): Promise<number> => page.evaluate(async () => (await window.studio.system.displays()).length);
  expect(await displays()).toBe(2);
  await page.evaluate(() => window.studio.db('settings.update', { outputMode: 'fullscreen' })); // the test template uses a window
  const where = () => app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('Output'));
    if (!w) return null;
    return { fullScreen: w.isFullScreen(), external: screen.getDisplayMatching(w.getBounds()).id !== screen.getPrimaryDisplay().id };
  });
  try {
    await search(page, 'Psalm 23:1');
    await expect(verse(page, 1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Control+Enter');
    await waitForOutput(app);
    await expect.poll(where, { timeout: 10_000 }).toEqual({ fullScreen: true, external: true });
    set('/internal');
    await expect.poll(displays, { timeout: 20_000 }).toBe(1);
    await page.waitForTimeout(3000);
    const lost = await where();
    console.log('Without the display:', JSON.stringify(lost), await page.getByTestId('live-status').textContent());
    expect(lost?.fullScreen ?? false).toBe(false); // never covers the controls
    await expect(page.getByRole('main')).toBeVisible();
    set('/extend');
    await expect.poll(displays, { timeout: 20_000 }).toBe(2);
    await expect.poll(where, { timeout: 15_000 }).toEqual({ fullScreen: true, external: true });
    await expect(stage(outputPage(app)!)).toContainText('The LORD is my shepherd');
  } finally {
    set('/extend');
    await app.close();
    removeDataDir(dir);
  }
});
