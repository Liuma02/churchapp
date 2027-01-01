import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import { fileURLToPath } from 'node:url';

const path = (p: string): string => fileURLToPath(new URL(p, import.meta.url));
const alias = {
  '@studio/shared': path('../../packages/shared/src/index.ts'),
  '@studio/scripture-engine': path('../../packages/scripture-engine/src/index.ts'),
  '@studio/database': path('../../packages/database/src/index.ts'),
  '@renderer': path('./renderer/src'),
};

// Written into the built pages. The dev server needs inline scripts and a socket, so it goes without.
const contentPolicy = {
  name: 'content-security-policy',
  apply: 'build' as const,
  transformIndexHtml: () => [{
    tag: 'meta', injectTo: 'head-prepend' as const,
    attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' studio-media:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: studio-media:; media-src 'self' blob: studio-media:; worker-src 'self' blob:; frame-src 'self'" },
  }],
};

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      outDir: 'out/main',
      rollupOptions: {
        input: { index: path('./electron/main/index.ts'), database: path('./electron/workers/database.ts'), virtualCamera: path('./electron/workers/virtualCamera.ts'), phones: path('./electron/workers/phones.ts') },
        external: ['better-sqlite3', 'koffi', 'ws'],
      },
    },
  },
  preload: {
    resolve: { alias },
    build: {
      outDir: 'out/preload',
      isolatedEntries: true,
      rollupOptions: {
        input: { operator: path('./electron/preload/operator.ts'), output: path('./electron/preload/output.ts'), engine: path('./electron/preload/engine.ts'), receiver: path('./electron/preload/receiver.ts') },
        // Sandboxed preload scripts must be single CommonJS files.
        output: { format: 'cjs', entryFileNames: '[name].js' },
      },
    },
  },
  renderer: {
    root: path('./renderer'),
    resolve: { alias },
    plugins: [react(), tailwindcss(), contentPolicy],
    build: {
      outDir: path('./out/renderer'),
      rollupOptions: { input: { index: path('./renderer/index.html'), output: path('./renderer/output.html'), engine: path('./renderer/engine.html'), receiver: path('./renderer/receiver.html') } },
    },
  },
});
