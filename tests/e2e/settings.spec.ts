import { expect, test } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { home, launch, newDataDir, removeDataDir, search, stage, verse, waitForOutput } from './helpers';

test('settings, themes, shortcuts and backup work and persist', async () => {
  const dir = newDataDir();
  let { app, page } = await launch(dir);
  await expect(home(page)).toBeVisible();
  const section = (name: string) => page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name });

  await page.keyboard.press('Control+,');
  await section('Appearance').click();
  await page.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'light');

  // Duplicate a theme, change it, make it the default and see it on the output.
  await section('Themes').click();
  await page.getByRole('button', { name: /Modern Broadcast/ }).click();
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await page.getByLabel('Theme name').fill('Our church');
  await page.getByLabel('Alignment').selectOption('Right');
  await expect(page.getByTestId('theme-preview').getByTestId('stage-text')).toHaveCSS('text-align', 'right');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('button', { name: /Our church/ })).toBeVisible();
  await page.getByRole('button', { name: 'Use as default' }).click();
  expect(readdirSync(join(dir, 'themes'))).toEqual(['modern-broadcast-copy-1.json']);

  // Change a shortcut; a clash is refused.
  await section('Keyboard shortcuts').click();
  const clear = page.getByRole('button', { name: 'Change shortcut for Clear output' });
  await clear.click();
  await page.keyboard.press('Control+k');
  await expect(page.getByText('Ctrl+K is already used for “Search scripture”.')).toBeVisible();
  await page.keyboard.press('F9');
  await expect(clear).toHaveText('F9');
  await search(page, 'John 11:35');
  await expect(verse(page, 35)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  const output = await waitForOutput(app);
  await expect(stage(output)).toContainText('Jesus wept.');
  await expect(stage(output)).toHaveCSS('text-align', 'right');
  await page.keyboard.press('F9');
  await expect(stage(output)).toHaveCount(0);

  // Back up, change something, restore.
  const backup = join(dir, 'test.psbackup');
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, backup);
  await page.keyboard.press('Control+,');
  await section('Data and backup').click();
  await expect(page.getByText(join(dir, 'database', 'bible.db'))).toBeVisible();
  await page.getByRole('button', { name: 'Back up' }).click();
  await expect(page.getByText(/Backup saved to/)).toBeVisible();
  expect(existsSync(backup)).toBe(true);
  // A theme deleted after the backup comes back with it.
  await section('Themes').click();
  await page.getByRole('button', { name: /Our church/ }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: /Our church/ })).toHaveCount(0);
  expect(readdirSync(join(dir, 'themes'))).toEqual([]);
  await section('Appearance').click();
  await page.getByRole('radio', { name: 'Midnight' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'midnight');
  await section('Data and backup').click();
  await page.getByRole('button', { name: 'Restore' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Choose backup' }).click();
  await expect(page.getByText('Backup restored')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'light');
  await section('Themes').click();
  await expect(page.getByRole('button', { name: /Our church/ })).toBeVisible();
  expect(readdirSync(join(dir, 'themes'))).toEqual(['modern-broadcast-copy-1.json']);
  await app.close();

  ({ app, page } = await launch(dir));
  await expect(home(page)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'light');
  await page.keyboard.press('Control+,');
  await section('Keyboard shortcuts').click();
  await expect(page.getByRole('button', { name: 'Change shortcut for Clear output' })).toHaveText('F9');
  await app.close();
  removeDataDir(dir);
});

test('the database process is restarted if it dies', async () => {
  const dir = newDataDir();
  const { app, page } = await launch(dir);
  await expect(home(page)).toBeVisible();
  const kill = () => app.evaluate(({ app: a }) => { const p = a.getAppMetrics().find((m) => m.name === 'Production Studio Database' || m.serviceName === 'Production Studio Database'); if (p) process.kill(p.pid); return Boolean(p); });
  expect(await kill()).toBe(true);
  await expect.poll(() => page.evaluate(async () => (await window.studio.db('bible.books', undefined)).ok), { timeout: 15_000 }).toBe(true);
  await search(page, 'Psalm 117');
  await expect(page.getByTestId('chapter-title')).toHaveText('Psalm 117');
  await app.close();
  removeDataDir(dir);
});

test('the databases can be moved to another folder and back', async () => {
  const dir = newDataDir();
  const target = join(dir, 'Other drive', 'Studio data');
  let { app, page } = await launch(dir);
  await expect(home(page)).toBeVisible();
  const choose = (path: string) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path);
  const openData = async () => { await page.keyboard.press('Control+,'); await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Data and backup' }).click(); };
  await page.evaluate(() => window.studio.db('presentations.create', { name: 'Kept through the move' }));
  await choose(target);
  await openData();
  await page.getByRole('button', { name: 'Change folder' }).first().click();
  await expect(page.getByText('The databases are now in the new folder')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(join(target, 'bible.db'))).toBeVisible();
  for (const folder of [target, join(dir, 'database')]) expect(existsSync(join(folder, 'application.db')), folder).toBe(true);
  await app.close();

  // Still there after a restart, with the data.
  ({ app, page } = await launch(dir));
  await expect(home(page)).toBeVisible();
  await expect(page.getByTestId('translation-status')).toHaveText('36,822 verses');
  expect(JSON.stringify(await page.evaluate(() => window.studio.db('presentations.list', undefined)))).toContain('Kept through the move');
  // Going back finds the old copies and asks before using them; cancelling changes nothing.
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); });
  await openData();
  await page.getByRole('button', { name: 'Use the standard folder' }).first().click();
  await expect(page.getByRole('button', { name: 'Change folder' }).first()).toBeEnabled();
  await expect(page.getByText(join(target, 'bible.db'))).toBeVisible();
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false }); });
  await page.getByRole('button', { name: 'Use the standard folder' }).first().click();
  await expect(page.getByText(join(dir, 'database', 'bible.db'))).toBeVisible({ timeout: 20_000 });
  await app.close();
  removeDataDir(dir);
});
