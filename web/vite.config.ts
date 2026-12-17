import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
  // (the voice pack's worker, kokoro.worker.ts, is a module: it loads the pack's engine with import())
  worker: { format: 'es' },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
  },
  server: {
    port: 4791,
    host: '127.0.0.1',
    strictPort: true,
    // Run the API with COCKPIT_DEV=1 so it accepts requests through this proxy. COCKPIT_PORT: the API of a dev copy
    // (npm run dev:sandbox runs one on 4799), so working on the page never touches the Cockpit in use on 4790.
    // Every request is marked as coming through here: anyone on this computer can reach this port, so the API lets
    // them in only with its key, which this browser gets by opening the API's own port once (server/lib/access.js).
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.COCKPIT_PORT || 4790}`,
        changeOrigin: true,
        headers: { 'x-cockpit-proxy': '1' },
      },
    },
  },
})
