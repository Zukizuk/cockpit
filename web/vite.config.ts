import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root,
  plugins: [react(), tailwindcss()],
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
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.COCKPIT_PORT || 4790}`, changeOrigin: true } },
  },
})
