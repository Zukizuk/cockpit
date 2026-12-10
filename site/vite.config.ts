import { defineConfig, type Plugin } from 'vite'
import { fillPage } from './src/render.ts'
import release from './src/release.json' with { type: 'json' }

// Fills index.html's release markers from src/release.json (written by scripts/fetch-release.mjs),
// so the version, downloads and changes are in the HTML itself.
function releaseData(): Plugin {
  return {
    name: 'cockpit-release-data',
    transformIndexHtml(html) {
      return fillPage(html, release)
    },
  }
}

export default defineConfig({
  plugins: [releaseData()],
  build: { target: 'es2022' },
})
