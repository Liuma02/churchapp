import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { errorsIn, home, launch, newDataDir, removeDataDir } from './helpers';

test('first start imports the Bible, shows progress and reaches Home', async () => {
  const dir = newDataDir(false);
  const { app, page, log } = await launch(dir);
  await expect(page.getByRole('progressbar', { name: 'Bible import' })).toBeVisible({ timeout: 15_000 });
  await expect(home(page)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('database-status')).toContainText('Ready');
  await expect(page.getByTestId('translation-status')).toHaveText('36,822 verses');
  for (const file of ['bible.db', 'application.db']) expect(existsSync(join(dir, 'database', file)), file).toBe(true);

  for (const name of ['Production', 'Cameras', 'Graphics', 'Audio', 'Recordings', 'Media Library']) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
    await expect(page.getByRole('main').getByText('not built yet')).toHaveCount(0);
    await expect(page.getByRole('main').getByRole('button').first()).toBeVisible();
  }
  expect(errorsIn(log)).toEqual([]);
  await app.close();
  removeDataDir(dir);
});

test('the interface has no Node.js access and cannot send SQL', async () => {
  const dir = newDataDir();
  const { app, page } = await launch(dir);
  await expect(home(page)).toBeVisible();
  const seen = await page.evaluate(async () => ({
    require: typeof (globalThis as Record<string, unknown>).require, process: typeof (globalThis as Record<string, unknown>).process,
    sql: await window.studio.db('sql.exec' as never, 'DROP TABLE verses' as never),
    bad: await window.studio.db('bible.chapter', { translation: "x' OR 1=1", bookNumber: 1, chapter: 1 }),
  }));
  expect(seen).toMatchObject({ require: 'undefined', process: 'undefined', sql: { ok: false, error: { code: 'UNKNOWN_OPERATION' } }, bad: { ok: false, error: { code: 'INVALID_INPUT' } } });
  await app.close();
  removeDataDir(dir);
});
