# Cockpit's website

One page: what Cockpit is, and the downloads for Windows, macOS and Linux. Plain HTML, CSS and one TypeScript file,
built with Vite. No framework, no analytics, no third-party scripts, and the fonts (Geist and Geist Mono, under the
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
| `index.html` | the page. Comments like `<!--release:files-mac-->` mark where the build puts release data. |
| `src/styles.css` | the styles: Cockpit's colours as tokens, light and dark |
| `src/main.ts` | the hero board, the theme switch, the download for the visitor's computer, the copy buttons |
| `src/release.ts` | the files, version and recent changes, from GitHub's latest release and `CHANGELOG.md` |
| `src/render.ts` | the markup for that data, used by the build and by the browser |
| `src/platform.ts` | which computer the visitor is on, and which Mac chip |
| `src/release.json` | the release the page was last built with (committed, so a build works offline) |
| `scripts/fetch-release.mjs` | runs before each build and rewrites `release.json` |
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
