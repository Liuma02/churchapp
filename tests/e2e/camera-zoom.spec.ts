import { expect, test, type Page } from '@playwright/test';
import { FAKE_DEVICES, errorsIn, home, launch, newDataDir, removeDataDir, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
let output: Page;
test.beforeAll(async () => { studio = await launch(newDataDir(), FAKE_DEVICES); await expect(home(studio.page)).toBeVisible(); });
test.afterAll(async () => { const errors = errorsIn(studio.log); await studio.app.close(); removeDataDir(studio.dataDir); expect(errors).toEqual([]); });

/** The part of the camera's picture that fills the output, measured from where the video really is. */
const shown = (page: Page) => page.getByTestId('camera-picture').first().evaluate((v) => {
  const [r, b] = [v.getBoundingClientRect(), v.parentElement!.getBoundingClientRect()];
  return { zoom: r.width / b.width, x: (b.left + b.width / 2 - r.left) / r.width, y: (b.top + b.height / 2 - r.top) / r.height, covers: r.left <= b.left + 1 && r.top <= b.top + 1 && r.right >= b.right - 1 && r.bottom >= b.bottom - 1 };
});
const expectShown = async (page: Page, zoom: number, x: number, y: number): Promise<void> => {
  await expect.poll(async () => { const s = await shown(page); return Math.max(Math.abs(s.zoom - zoom), Math.abs(s.x - x) * 4, Math.abs(s.y - y) * 4); }).toBeLessThan(0.1);
  expect((await shown(page)).covers).toBe(true);
};

test('the camera zooms on the output, in and out and to a target', async () => {
  const { app, page } = studio;
  await page.keyboard.press('Control+5');
  await page.getByRole('button', { name: 'Add camera' }).first().click();
  await page.getByRole('menuitem').first().click();
  await expect(page.getByTestId('camera-card')).toContainText('Connected');
  await page.keyboard.press('Control+4');
  await page.getByRole('button', { name: /^Make a scene from/ }).click();
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  output = await waitForOutput(app);
  await expect(output.getByTestId('camera-picture')).toHaveAttribute('data-status', 'live');
  await expectShown(output, 1, 0.5, 0.5);

  const panel = page.getByRole('region', { name: 'Camera', exact: true });
  await panel.getByRole('button', { name: 'Zoom in' }).click({ clickCount: 2, delay: 30 });
  await expectShown(output, 1.5625, 0.5, 0.5);
  await panel.getByRole('button', { name: 'Zoom out' }).click();
  await expectShown(output, 1.25, 0.5, 0.5);

  const target = panel.getByTestId('camera-target');
  const box = (await target.boundingBox())!;
  await target.click({ position: { x: box.width * 0.7, y: box.height * 0.35 } });
  await expectShown(output, 2, 0.7, 0.35);
  await expectShown(page, 2, 0.7, 0.35);
  // A corner stops at the edge of the picture.
  await target.click({ position: { x: 2, y: 2 } });
  await expectShown(output, 2, 0.25, 0.25);

  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75, { steps: 5 });
  await page.mouse.up();
  await expectShown(output, 4, 0.625, 0.625);
  await page.screenshot({ path: 'test-results/zoom-production.png' });
  await output.screenshot({ path: 'test-results/zoom-output.png' });

  await panel.getByRole('button', { name: 'Whole picture' }).click();
  await expectShown(output, 1, 0.5, 0.5);
});

test('a mirrored camera zooms to the spot that was clicked', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+5');
  const card = page.getByTestId('camera-card');
  await card.getByRole('checkbox', { name: 'Flip left to right' }).check();
  const target = card.getByTestId('camera-target');
  const box = (await target.boundingBox())!;
  await target.click({ position: { x: box.width * 0.7, y: box.height * 0.4 } });
  await expectShown(output, 2, 0.7, 0.4);
  await page.screenshot({ path: 'test-results/zoom-cameras.png' });
});
