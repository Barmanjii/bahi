import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** A static host sends no headers, so the page itself says that nothing may be loaded from or sent anywhere else. */
const policy: Plugin = {
  name: 'policy',
  transformIndexHtml: () => [{ tag: 'meta', injectTo: 'head-prepend', attrs: { 'http-equiv': 'Content-Security-Policy', content: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'" } }],
}

/** `--mode browser` builds the demo that needs no server: the same server code, on SQLite compiled for the browser. */
export default defineConfig(({ mode }) => ({
  root: 'web',
  base: mode === 'browser' ? './' : '/',
  plugins: [react(), mode === 'browser' && policy],
  resolve: mode === 'browser' ? { alias: Object.fromEntries(['sqlite', 'fs', 'path', 'crypto'].map((name) => [`node:${name}`, here(`web/src/browser/node.ts`)])) } : {},
  build: { outDir: mode === 'browser' ? '../dist-browser' : '../dist', emptyOutDir: true },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  server: { host: '127.0.0.1', proxy: { '/api': { target: 'http://127.0.0.1:4321', changeOrigin: true } } },
}))
