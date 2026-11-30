#!/bin/bash
# Installs Cockpit from this folder (an unzipped Mac release) for the current Mac user. No admin rights needed.
#
#   - copies Cockpit.app, which holds Cockpit's server and its own Node, to ~/Applications (or --dir <folder>)
#   - starts the server at login (--no-startup skips it)
#   - offers to connect Cockpit to Claude Code, if Claude Code is installed (--claude yes|no to answer up front):
#     the show and snippet tools, and the Outputs list (a hook that lists what each turn made)
#   - opens Cockpit (--no-open skips it)
#
# Running it again updates an installed copy. Your notes and board are never touched: they live in ~/.cockpit and
# Documents/Cockpit. Cockpit.app/Contents/Resources/uninstall.sh takes the app away.
set -e
from="$(cd "$(dirname "$0")" && pwd)"
dir="$HOME/Applications"
startup=1
open_it=1
claude_answer=ask
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) dir="${2:?--dir needs a folder}"; shift ;;
    --no-startup) startup=0 ;;
    --no-open) open_it=0 ;;
    --claude) claude_answer="${2:?--claude needs yes, no or ask}"; shift ;;
    *) echo "install.sh: unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
src="$from/Cockpit.app"
[ -f "$src/Contents/Resources/app/server/index.js" ] || { echo "Run this from the unzipped Cockpit folder (Cockpit.app should be beside it)." >&2; exit 1; }

mkdir -p "$dir"
dir="$(cd "$dir" && pwd)"
app="$dir/Cockpit.app"
res="$app/Contents/Resources"
node="$res/runtime/node"
step() { echo "  $1"; }
echo
echo "Installing Cockpit to $dir"

# the processes run from this copy: their command starts with its window's program or its Node, by either path to it
# (the app itself sees the one with links followed, /private/var for /var). Compared as text: a path may hold anything.
running() {
  local real
  real="$(cd "$dir" && pwd -P)/Cockpit.app"
  ps -axo pid=,command= | while read -r pid cmd; do
    case "$cmd" in
      "$app/Contents/MacOS/Cockpit" | "$app/Contents/MacOS/Cockpit "* | "$node" | "$node "* | \
        "$real/Contents/MacOS/Cockpit" | "$real/Contents/MacOS/Cockpit "* | "$real/Contents/Resources/runtime/node" | "$real/Contents/Resources/runtime/node "*) echo "$pid" ;;
    esac
  done
}
# an update: stop what runs from the old copy first (its window, its server, Claude's link to it), so it can be replaced
if [ -d "$app" ]; then
  pids="$(running | tr '\n' ' ')"
  if [ -n "${pids// /}" ]; then
    kill $pids 2>/dev/null || true
    for _ in $(seq 20); do
      alive=""
      for p in $pids; do kill -0 "$p" 2>/dev/null && alive=1; done
      [ -z "$alive" ] && break
      sleep 0.25
    done
  fi
  # a clone's Cockpit.app (npm run setup:mac) names its own start.sh; the installed one takes its place
  was="$(/usr/libexec/PlistBuddy -c 'Print :CockpitStart' "$app/Contents/Info.plist" 2>/dev/null || true)"
  case "$was" in /*) step "Replacing the Cockpit.app of the clone at ${was%/scripts/mac/start.sh} (npm run setup:mac there makes it again, as Cockpit (dev))" ;; esac
fi

# copied beside it, then swapped in: a failed copy leaves the old app as it was (and the old one is only deleted
# once the new one is in its place)
new="$(mktemp -d "$dir/.Cockpit-installing.XXXXXX")"
trap 'rm -rf "$new"' EXIT
/usr/bin/ditto "$src" "$new/Cockpit.app"
# Cockpit isn't notarised by Apple. You chose to install it (and for a zip from the browser, said Open Anyway to this
# installer), so the app it puts in place doesn't ask again: its "came from the internet" mark comes off
/usr/bin/xattr -dr com.apple.quarantine "$new/Cockpit.app" 2>/dev/null || true
old=""
if [ -e "$app" ]; then
  old="$(mktemp -d "$dir/.Cockpit-old.XXXXXX")"
  mv "$app" "$old/"
fi
if ! mv "$new/Cockpit.app" "$app"; then
  [ -n "$old" ] && mv "$old/Cockpit.app" "$app" && rmdir "$old"
  exit 1
fi
[ -n "$old" ] && rm -rf "$old"
rm -rf "$new"
trap - EXIT
# Finder, Launchpad and the Dock show the new one straight away
touch "$app"
step "Copied Cockpit.app (not notarised by Apple, so macOS's check for downloads is skipped for it)"

# the server at login (this replaces one a clone set up): its own Node, nothing from this shell
if [ "$startup" = 1 ]; then
  COCKPIT_NODE='' /bin/bash "$res/app/scripts/mac/install-startup.sh" >/dev/null
  step 'The server starts at login'
fi

# another Cockpit already answering on its port (a clone's, say) keeps it until it stops: say so
port="${COCKPIT_PORT:-4790}"
other="$(curl -fsS -m 1 "http://127.0.0.1:$port/api/health" 2>/dev/null | sed -n 's/.*"app":"cockpit".*"pid":\([0-9]*\).*/\1/p')"
if [ -n "$other" ]; then
  cmd="$(ps -p "$other" -o command= 2>/dev/null || true)"
  case "$cmd" in "$node "* | "$(cd "$dir" && pwd -P)/Cockpit.app/Contents/Resources/runtime/node "*) ;; *) step "Another Cockpit is running ($cmd). Quit it, or log out and back in, and this one takes over." ;; esac
fi

ask() { # question, default (y or n) -> yes if the answer is yes; no one to answer (no Terminal) is a no
  local answer
  read -r -p "$1" answer || { echo; return 1; }
  if [ -z "$answer" ]; then [ "$2" = y ]; else [[ "$answer" =~ ^[yY] ]]; fi
}
if command -v claude >/dev/null && [ "$claude_answer" != no ]; then
  if [ "$claude_answer" = yes ] || ask '  Connect Claude Code to Cockpit (the show and snippet tools)? [Y/n] ' y; then
    claude mcp remove --scope user cockpit >/dev/null 2>&1 || true
    if claude mcp add --scope user cockpit -- "$node" "$res/app/server/mcp.js" >/dev/null; then step 'Connected Claude Code'; else step "Couldn't connect Claude Code (claude mcp add failed)"; fi
  fi
  # the Outputs list: a hook that lists what each turn made (skip it if a Claude Code mod already feeds Outputs)
  if [ -d "$HOME/.claude/mods/deliverables-tray" ]; then
    question='  A Claude Code mod already feeds Outputs here. Add Cockpit'"'"'s Outputs hook too? [y/N] '; default=n
  else
    question='  Also list what each Claude turn makes under Outputs? [Y/n] '; default=y
  fi
  if [ "$claude_answer" = yes ] || ask "$question" "$default"; then
    if "$node" "$res/app/scripts/claude-setup.mjs" add-hook --node "$node" >/dev/null; then step 'Added the Outputs hook'; else step "Couldn't add the Outputs hook"; fi
  fi
fi

echo
echo "Done. Open Cockpit from Launchpad or Spotlight, or keep it in the Dock."
echo "Keep Cockpit.app where it is (its login start points there); to move it, run the installer again with --dir."
echo "To remove it: \"$res/uninstall.sh\" (your notes and board stay)."
[ "$open_it" = 1 ] && /usr/bin/open "$app"
exit 0
