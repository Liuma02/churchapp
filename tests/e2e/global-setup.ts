import { mkdirSync } from 'node:fs';
import { TEMPLATE, home, launch, removeDataDir } from './helpers';

/** Runs the real first start once and keeps its data folder, so other tests need not import again. */
export default async function setup(): Promise<void> {
  removeDataDir(TEMPLATE);
  mkdirSync(TEMPLATE, { recursive: true });
  const { app, page } = await launch(TEMPLATE);
  await home(page).waitFor({ timeout: 60_000 });
  await page.evaluate(() => window.studio.db('settings.update', { outputMode: 'windowed' }));
  await app.close();
}
