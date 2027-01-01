// The phone's page (docs/phone.md), built on its own after the board's, into web/dist/phone: Cockpit sends it to the
// user's server with the boards they chose.
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: at('.'),
  // (it can lie anywhere on the server)
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: '@', replacement: at('../src') },
      // pdf.js as made for browsers a year or two old: a phone isn't always up to date
      { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
      { find: /^pdfjs-dist\/build\//, replacement: 'pdfjs-dist/legacy/build/' },
    ],
  },
  build: {
    outDir: at('../dist/phone'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 4000,
    // (which files this version is made of: public/sw.js drops the others)
    manifest: 'files.json',
  },
})
