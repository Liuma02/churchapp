// Bundles a TypeScript script with the workspace packages and runs it in Electron's Node.js runtime.
//   node scripts/run-ts.mjs scripts/benchmark.ts [arguments]
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [script, ...args] = process.argv.slice(2);
const name = basename(script, '.ts');
await build({
  configFile: false, root, logLevel: 'warn',
  resolve: { alias: Object.fromEntries(['shared', 'scripture-engine', 'database'].map((p) => [`@studio/${p}`, join(root, `packages/${p}/src/index.ts`)])) },
  ssr: { noExternal: true, external: ['better-sqlite3'] },
  build: { ssr: resolve(script), outDir: 'node_modules/.cache/scripts', emptyOutDir: false, rollupOptions: { output: { entryFileNames: `${name}.mjs` } } },
});
const run = spawnSync(process.execPath, [join(root, 'scripts/run-electron-node.mjs'), join(root, `node_modules/.cache/scripts/${name}.mjs`), ...args], { stdio: 'inherit' });
process.exit(run.status ?? 1);
