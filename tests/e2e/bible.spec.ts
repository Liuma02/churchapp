import { expect, test } from '@playwright/test';
import { errorsIn, home, launch, newDataDir, removeDataDir, search, stage, verse, waitForOutput, type Studio } from './helpers';

test.describe.configure({ mode: 'serial' });
let studio: Studio;
test.beforeAll(async () => { studio = await launch(newDataDir()); await expect(home(studio.page)).toBeVisible(); });
test.afterAll(async () => { expect(errorsIn(studio.log)).toEqual([]); await studio.app.close(); removeDataDir(studio.dataDir); });

test('a reference opens its chapter and selects the verse', async () => {
  const { page } = studio;
  await search(page, 'jn 3 16');
  await expect(page.getByTestId('chapter-title')).toHaveText('John 3');
  await expect(verse(page, 16)).toHaveAttribute('aria-selected', 'true');
  await expect(verse(page, 16)).toContainText('For God so loved the world');
  await search(page, 'Matthew 5:3-12');
  await expect(page.locator('#scripture-reader [aria-selected="true"]')).toHaveCount(10);
});

test('phrase search highlights the match and opens it', async () => {
  const { page } = studio;
  await search(page, '"The Lord is my shepherd"');
  await expect(page.getByTestId('result-summary')).toHaveText('1 verse with this exact phrase');
  await expect(page.locator('mark')).toHaveText('The LORD is my shepherd');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('chapter-title')).toHaveText('Psalm 23');
  await expect(page.locator('#scripture-reader')).toContainText('A Psalm of David.');
});

test('results can be moved through by keyboard, filtered and extended', async () => {
  const { page } = studio;
  await search(page, 'shepherd');
  const rows = page.getByRole('listbox', { name: 'Search results' }).getByRole('option');
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.getByLabel('Search in book').selectOption('Psalms');
  await expect(rows.first()).toContainText('Psalms');
  await page.getByLabel('Search in book').selectOption('');
  await search(page, 'grace');
  await expect(rows).toHaveCount(50);
  await page.getByRole('button', { name: /Show more/ }).click();
  await expect(rows).toHaveCount(100);
});

test('suggestions follow typing and can be chosen by keyboard', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+k');
  await page.keyboard.type('philipp');
  const option = page.getByRole('listbox', { name: 'Suggestions' }).getByRole('option');
  await expect(option.first()).toContainText('Philippians');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('4:13');
  await expect(option.first()).toContainText('I can do all things through Christ');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('chapter-title')).toHaveText('Philippians 4');
});

test('ambiguous, impossible and unmatched searches explain themselves', async () => {
  const { page } = studio;
  await search(page, 'ju 3');
  await page.getByRole('main').getByRole('button', { name: 'Judges 3' }).click();
  await expect(page.getByTestId('chapter-title')).toHaveText('Judges 3');
  await search(page, 'John 3:99');
  await expect(page.getByText('John 3 has 36 verses; verse 99 does not exist.')).toBeVisible();
  await search(page, '"Love is patient"');
  await page.getByRole('button', { name: 'Open 1 Corinthians 13:4' }).click();
  await expect(verse(page, 4)).toContainText('Charity suffereth long');
});

test('verses are selected with mouse and keyboard, and chapters are stepped', async () => {
  const { page } = studio;
  await search(page, 'Genesis 1');
  await verse(page, 1).click();
  await verse(page, 3).click({ modifiers: ['Shift'] });
  await verse(page, 5).click({ modifiers: ['Control'] });
  const tools = page.getByRole('region', { name: 'Selected scriptures' });
  await expect(tools).toContainText('Genesis 1:1-3');
  await expect(tools).toContainText('Genesis 1:5');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#scripture-reader [aria-selected="true"]')).toHaveCount(1);
  await expect(verse(page, 6)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('chapter-title')).toHaveText('Genesis 2');
  await page.getByRole('button', { name: 'Previous chapter' }).click();
  await expect(page.getByTestId('chapter-title')).toHaveText('Genesis 1');
  await page.getByRole('radio', { name: 'New' }).click();
  await page.getByRole('listbox', { name: 'Bible books' }).getByRole('option', { name: /^Romans/ }).click();
  await page.getByRole('button', { name: 'Chapter 8', exact: true }).click();
  await expect(page.getByTestId('chapter-title')).toHaveText('Romans 8');
});

test('scripture can be copied, favourited and organised', async () => {
  const { app, page } = studio;
  // The real clipboard belongs to whoever is using this computer, so it is replaced.
  await app.evaluate(({ clipboard }) => { clipboard.writeText = (text: string) => { (globalThis as Record<string, unknown>).copied = text; }; });
  await search(page, 'Rom 8:28');
  await expect(verse(page, 28)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Shift+C');
  await expect.poll(() => app.evaluate(() => (globalThis as Record<string, unknown>).copied)).toMatch(/^And we know that all things work together for good[^]*\nRomans 8:28 \(KJV\)$/);
  await page.keyboard.press('Control+d');
  const favourites = page.getByRole('region', { name: 'Favourites' });
  await expect(favourites).toContainText('Romans 8:28');
  await favourites.getByText('Romans 8:28').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to new collection' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Comfort');
  await page.keyboard.press('Enter');
  await expect(favourites.getByLabel('Collection', { exact: true })).toContainText('Comfort (1)');
});

test('searches appear on Home', async () => {
  const { page } = studio;
  await page.keyboard.press('Control+1');
  await page.getByRole('region', { name: 'Recent scripture searches' }).getByRole('button', { name: /shepherd/ }).first().click();
  await expect(page.getByTestId('result-summary')).toContainText('verse');
});

test('a new search typed while the last one finishes is not lost', async () => {
  const { page } = studio;
  for (let i = 0; i < 20; i++) {
    await search(page, 'Philippians 4:13');
    await page.waitForTimeout(i);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(12);
    await page.keyboard.type('ju 3');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main').getByRole('button', { name: 'Judges 3' })).toBeVisible();
  }
});

test('the Apocrypha is browsed, searched and projected', async () => {
  const { app, page } = studio;
  const title = page.getByTestId('chapter-title');
  const books = page.getByRole('listbox', { name: 'Bible books' });
  await search(page, 'Revelation 22:21');
  await expect(title).toHaveText('Revelation 22');
  await page.getByRole('button', { name: 'Next chapter' }).click();
  await expect(title).toHaveText('1 Esdras 1');
  await expect(page.getByRole('radio', { name: 'Apocrypha' })).toBeChecked();
  await expect(books.getByRole('option')).toHaveCount(14);
  await books.getByRole('option', { name: /^Rest of Esther/ }).click();
  await expect(title).toHaveText('Rest of Esther 10');
  await expect(page.locator('#scripture-reader [data-verse]').first()).toHaveAttribute('data-verse', '4');
  await expect(page.getByRole('button', { name: /^Chapter \d+$/ })).toHaveCount(7);
  await page.screenshot({ path: 'test-results/apocrypha.png' });
  // The keyboard starts at the first verse there is, and leaves the book at both ends.
  await page.locator('#scripture-reader').focus();
  await page.keyboard.press('ArrowDown');
  await expect(verse(page, 4)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(title).toHaveText('Judith 16');
  await expect(verse(page, 25)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(title).toHaveText('Rest of Esther 10');
  await expect(verse(page, 4)).toHaveAttribute('aria-selected', 'true');

  await search(page, 'praise famous men');
  await expect(page.getByTestId('result-summary')).toHaveText('1 verse with this exact phrase'); await expect(page.locator('#search-results')).toBeFocused(); await page.keyboard.press('Enter');
  await expect(title).toHaveText('Ecclesiasticus 44');
  await search(page, 'Bel and the Dragon 5');
  await expect(title).toHaveText('Bel and the Dragon 1');
  await search(page, 'Prayer of Azariah 1:29');
  await expect(verse(page, 29)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  const output = await waitForOutput(app);
  await expect(output.getByTestId('stage-book')).toHaveText('Song of the Three Holy Children');
  await expect(stage(output)).toContainText('Blessed art thou, O Lord God of our fathers');
  await output.screenshot({ path: 'test-results/apocrypha-output.png' });
  await search(page, '2 Maccabees 15:39');
  await expect(title).toHaveText('2 Maccabees 15');
  await expect(page.getByRole('button', { name: 'Next chapter' })).toBeDisabled();
});
