import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { fillChangelog } from './src/changelog.ts'
import { fillPage } from './src/render.ts'
import release from './src/release.json' with { type: 'json' }

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))
const CHANGELOG = here('../CHANGELOG.md')

// Fills index.html's release markers from src/release.json (written by scripts/fetch-release.mjs), so the version,
// downloads and changes are in the HTML itself; and changelog.html from the repository's own CHANGELOG.md, read
// each time the page is built (or reloaded in dev).
function pageData(): Plugin {
  return {
    name: 'cockpit-page-data',
    transformIndexHtml(html, ctx) {
      if (ctx.filename.endsWith('changelog.html')) {
        const md = existsSync(CHANGELOG) ? readFileSync(CHANGELOG, 'utf8') : null
        if (!md) console.warn(`No ${CHANGELOG}: the changelog page links to GitHub instead.`)
        return fillChangelog(html, md)
      }
      if (ctx.filename.endsWith('docs.html')) return html
      return fillPage(html, release)
    },
  }
}

export default defineConfig({
  plugins: [pageData()],
  build: {
    target: 'es2022',
    rollupOptions: { input: { main: here('index.html'), changelog: here('changelog.html'), docs: here('docs.html') } },
  },
})
