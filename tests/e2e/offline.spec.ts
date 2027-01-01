import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { home, launch, newDataDir, removeDataDir, search, stage, verse, waitForOutput } from './helpers';

/** Connections to other machines held by the application's processes, from Windows itself. */
function remoteConnections(pids: number[]): string[] {
  const script = `$ids=@(${pids.join(',')}); @(Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.State -ne 'Listen' -and $_.RemoteAddress -notin '127.0.0.1','::1','0.0.0.0','::' } | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort) $($_.State)" }) -join ';'`;
  return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(';').filter(Boolean);
}

test('everything works from first start with no network', async () => {
  const dir = newDataDir(false); // includes the first-run import
  // Every route out is a dead end: name lookups fail and the proxy does not exist.
  const { app, page, log } = await launch(dir, ['--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=127.0.0.1:9']);
  await app.evaluate(({ session }) => { session.defaultSession.enableNetworkEmulation({ offline: true }); });
  await expect(home(page)).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('translation-status')).toHaveText('36,822 verses');
  expect(await page.evaluate(() => fetch('https://example.com').then(() => 'reached', () => 'refused'))).toBe('refused');

  await search(page, 'faith without works');
  await expect(page.getByTestId('result-summary')).toHaveText('2 verses with this exact phrase');
  await search(page, 'John 3:16');
  await expect(verse(page, 16)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Control+Shift+A');
  await expect(page.getByRole('region', { name: 'Presentation queue' })).toContainText('John 3:16');
  await page.keyboard.press('Control+Enter');
  const output = await waitForOutput(app);
  await expect(stage(output)).toContainText('For God so loved the world');
  expect(await output.evaluate(() => [...document.fonts].some((f) => f.family.includes('Source Serif 4') && f.status === 'loaded'))).toBe(true);
  await page.keyboard.press('F8');
  await expect(stage(output)).toHaveCount(0);
  await page.keyboard.press('Control+3');
  await expect(page.getByRole('listbox', { name: 'Slides' }).getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Control+,');
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Themes' }).click();
  await expect(page.getByRole('button', { name: /Classic Church/ })).toBeVisible();

  const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.pid));
  expect(pids.length).toBeGreaterThanOrEqual(4);
  expect(remoteConnections(pids)).toEqual([]);
  // The only request ever refused is the one this test made on purpose.
  expect(log.filter((l) => l.includes('[network] refused')).every((l) => l.includes('example.com'))).toBe(true);
  await app.close();
  removeDataDir(dir);
});
