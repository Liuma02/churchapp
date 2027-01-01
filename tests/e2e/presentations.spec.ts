import { expect, test, type Page } from '@playwright/test';
import { errorsIn, home, launch, newDataDir, removeDataDir, search, stage, verse, waitForOutput } from './helpers';

const slides = (page: Page) => page.getByRole('listbox', { name: 'Slides' }).getByRole('option');
const labels = async (page: Page): Promise<string[]> => (await slides(page).evaluateAll((all) => all.map((e) => e.getAttribute('aria-label') ?? ''))).map((l) => l.replace(/^Slide \d+, /, ''));

test('presentations are built, edited live, and survive a restart', async () => {
  const dir = newDataDir();
  let { app, page, log } = await launch(dir);
  await expect(home(page)).toBeVisible();

  // Create, then add from the reference field.
  await page.keyboard.press('Control+3');
  await page.getByRole('button', { name: 'New presentation' }).last().click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Sunday morning');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('presentation-title')).toHaveText('Sunday morning');
  const add = page.getByLabel('Scripture reference to add');
  await add.fill('Ju 3');
  await add.press('Enter');
  await expect(page.getByRole('alert')).toContainText('matches 2 books');
  await add.fill('John 3:16; Psalm 23');
  await add.press('Enter');
  await expect.poll(() => labels(page)).toEqual(['John 3:16', 'Psalm 23:1-4', 'Psalm 23:5-6']);

  // Add from the Bible.
  await search(page, 'Rom 8:28');
  await expect(verse(page, 28)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+A');
  await expect(page.getByRole('region', { name: 'Presentation queue' })).toContainText('Romans 8:28');

  // Reorder by keyboard and by dragging.
  await page.keyboard.press('Control+3');
  await slides(page).nth(3).click();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => labels(page)).toEqual(['John 3:16', 'Psalm 23:1-4', 'Romans 8:28', 'Psalm 23:5-6']);
  await slides(page).nth(2).dragTo(slides(page).nth(0));
  await expect.poll(() => labels(page)).toEqual(['Romans 8:28', 'John 3:16', 'Psalm 23:1-4', 'Psalm 23:5-6']);

  // Project a slide, then edit it: the output follows.
  await slides(page).nth(0).dblclick();
  const output = await waitForOutput(app);
  await expect(stage(output)).toContainText('all things work together for good');
  await expect(stage(output)).toContainText('Romans 8:28');
  await page.getByLabel('Show reference').uncheck();
  await expect(stage(output)).not.toContainText('Romans 8:28');
  await page.getByLabel('Slide theme').selectOption('Modern Broadcast');
  await expect(stage(output)).toHaveCSS('font-family', /Archivo/);

  // Removing the slide that is live clears it instead of showing another.
  await slides(page).nth(0).click();
  await page.keyboard.press('Delete');
  await expect.poll(() => labels(page)).toEqual(['John 3:16', 'Psalm 23:1-4', 'Psalm 23:5-6']);
  await expect(stage(output)).toHaveCount(0);

  // Duplicate, rename and delete.
  await page.getByRole('button', { name: 'Duplicate presentation' }).click();
  await expect(page.getByTestId('presentation-title')).toHaveText('Sunday morning (copy)');
  await page.getByRole('button', { name: 'Rename presentation' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Evening');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('presentation-title')).toHaveText('Evening');
  await page.getByRole('option', { name: /Sunday morning/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('listbox', { name: 'Presentations' }).getByRole('option')).toHaveCount(1);
  expect(errorsIn(log)).toEqual([]);
  await app.close();

  // Restart: the same presentation is open, with its slides and the recent search.
  ({ app, page, log } = await launch(dir));
  await expect(home(page)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recent scripture searches' })).toContainText('Rom 8:28');
  await page.getByRole('region', { name: 'Recent presentations' }).getByRole('button', { name: /Evening/ }).click();
  await expect.poll(() => labels(page)).toEqual(['John 3:16', 'Psalm 23:1-4', 'Psalm 23:5-6']);
  await app.close();
  removeDataDir(dir);
});
