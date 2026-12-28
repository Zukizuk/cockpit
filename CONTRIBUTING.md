# Contributing to Cockpit

Bug reports, ideas and pull requests are welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the shape of it.
- Cockpit aims to stay small. A change that adds a setting, a panel or a paragraph of instructions needs a
  good reason; a change that removes one is usually welcome.

## Setting up

See [Develop](README.md#develop) in the README. In short: Node 20+, Windows, macOS or Linux, `npm install`, then `npm start`.
Work against a second server with its own folders (`COCKPIT_PORT`, `COCKPIT_HOME`, `COCKPIT_DATA`) so your own
board and notes stay out of it.

## Making a change

- Keep to the style around you: plain names, short functions, a one-line comment saying *why* where it isn't
  obvious.
- The server has no framework and few dependencies. Prefer Node's own modules.
- UI: minimal, and right in both light and dark (colours over a surface use `--ink`, never plain white). No purple or
  blue "AI" gradients. Nothing bigger than its content, no instruction paragraphs, short placeholders. Every board
  action needs a keyboard way and a mouse way.
- Hover text goes through `Tip` (`web/src/components/Tip.tsx`), not `title=`. A test checks it.
- Never bind something that moves or hides cards to a bare letter key: stray typing can set it off.
- Add or update tests in `test/` for server behaviour.
- Add a line to [CHANGELOG.md](CHANGELOG.md) under "Coming next" (New, Improved or Fixed, in plain words). It
  becomes "What's new" in the app at the next release.

## Checks

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npm run build
```

CI runs the same on every pull request. The browser tests are not in it: after `npm run build`, run the ones your
change touches (`node --test --test-name-pattern="..." test/e2e/board.e2e.mjs`), or all with `npm run test:e2e:fast`.

## Pull requests

- One change per pull request, with a short description of what and why, and a screenshot for anything visible.
- By contributing, you agree your work is released under the [MIT license](LICENSE).

## Releasing (maintainers)

1. Update `version` in `package.json`, and turn "Coming next" in the CHANGELOG into `## <date> (version X)`.
2. Run `npm test`, commit, tag it (`git tag vX`) and push both. The release workflow builds the Windows, Mac and
   Linux files and attaches them to a GitHub release.
