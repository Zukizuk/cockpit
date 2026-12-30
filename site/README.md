# Cockpit's website

Three pages: home (what Cockpit is for, and the downloads for Windows, macOS and Linux), docs (what to ask for, every
kind of card and shortcut) and the changelog. Plain HTML, CSS and a little TypeScript, built with Vite. No framework, no analytics, no third-party scripts, and the fonts (Geist and Geist Mono, under the
SIL Open Font License) are served from the site itself.

## Run it

```bash
cd site
npm install
npm run dev      # http://localhost:5173, reloads as you edit
npm run build    # fetches the newest release, then builds into dist/
npm run preview  # serves dist/
```

## Where things are

| File | What it is |
| --- | --- |
| `index.html` | the home page. Comments like `<!--release:files-mac-->` mark where the build puts release data. |
| `docs.html` | the docs. Its card and shortcut lists are the app's `?` list, word for word (`test/card-kinds.test.js` checks). |
| `changelog.html` | the changelog, filled in from `CHANGELOG.md` by the build |
| `src/styles.css` | the styles: Cockpit's colours as tokens, light and dark |
| `src/main.ts` | the home page: the hero board (a security review answered in clicks) and the download for the visitor's computer |
| `src/docs-page.ts` | the docs page's script |
| `src/copy.ts` | the copy buttons, and ⌘ for Ctrl on a Mac |
| `src/release.ts` | the files, version and recent changes, from GitHub's latest release and `CHANGELOG.md` |
| `src/render.ts` | the markup for that data, used by the build and by the browser |
| `src/platform.ts` | which computer the visitor is on, and which Mac chip |
| `src/release.json` | the release the page was last built with (committed, so a build works offline) |
| `scripts/fetch-release.mjs` | runs before each build and rewrites `release.json` |
| `public/og.png` | the sharing card: a picture of the hero, 1200 by 630. Take a new one when the headline changes. |
| `public/theme.js` | applies the visitor's saved theme before the page paints |
| `vercel.json` | the security headers (Content-Security-Policy, HSTS and others) and caching |

## Release data

`npm run build` first asks GitHub for the newest release and the changelog. If GitHub can't be reached (offline, or
the 60 requests an hour GitHub allows a shared build machine), it says so and builds with the committed
`release.json`; `SITE_STRICT=1` makes that fail the build instead. `GITHUB_TOKEN`, if set, is sent to raise the limit.

In the browser, the page asks GitHub once per visit (cached for the visit, given up after 4 seconds). If there's a
newer release than the build, the version and download links update. If GitHub doesn't answer, the page stays as
built. The page works without JavaScript: every link and install line is in the HTML.

When a release lacks a platform's file (a build can lag behind), that platform's button goes to the releases page,
never a missing file.

## Deploy on Vercel

Import the repository on vercel.com and set:

- **Root Directory:** `site`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`

Each push to `main` redeploys, which also picks up a new release. `vercel.json` sets the headers. Once there's a
domain, make `og:image` in `index.html` an absolute URL, since some sites need one for the sharing card.

## Tests

From the repository root:

```bash
node --test test/site-*.test.js    # release data, rendering, platform detection (also part of npm test)
node --test test/e2e/site.e2e.mjs  # builds the site and checks it in Edge; COCKPIT_E2E_BROWSER=webkit for WebKit
```

The browser test serves the build with `vercel.json`'s headers, so a change that the Content-Security-Policy would
block fails it.
