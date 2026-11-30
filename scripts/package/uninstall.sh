#!/bin/bash
# Takes Cockpit away from this Mac: its login start, Claude Code's link to it (the show and snippet tools and the
# Outputs hook, when they're this copy's; --claude no leaves them), its server and the app itself. Your notes and board
# stay: they live in ~/.cockpit and Documents/Cockpit. It's inside the app, at Cockpit.app/Contents/Resources/uninstall.sh.
#
# (All in a function, read before it runs: the app, and this file with it, is gone by the end.)
main() {
  set -e
  local res app node claude_answer=ask
  res="$(cd "$(dirname "$0")" && pwd)"
  app="$(cd "$res/../.." && pwd)"
  node="$res/runtime/node"
  # only ever a Cockpit app: the one this file is inside
  if [ ! -f "$res/app/server/index.js" ] || [ ! -x "$node" ] || [ ! -f "$app/Contents/Info.plist" ]; then
    echo "uninstall.sh: run the one inside Cockpit.app (Cockpit.app/Contents/Resources/uninstall.sh)" >&2
    exit 1
  fi
  while [ $# -gt 0 ]; do
    case "$1" in
      --claude) claude_answer="${2:?--claude needs yes or no}"; shift ;;
      *) echo "uninstall.sh: unknown option $1" >&2; exit 2 ;;
    esac
    shift
  done
  echo
  echo "Removing Cockpit ($app)"

  # the login start, if it's this copy's, or an installed Cockpit's that isn't there any more (moved, say); a clone's
  # is left alone
  local agent="$HOME/Library/LaunchAgents/com.zukizuk.cockpit.server.plist" starts
  starts="$(/usr/libexec/PlistBuddy -c 'Print :ProgramArguments:1' "$agent" 2>/dev/null || true)"
  if [ "$starts" = "$res/app/scripts/mac/start.sh" ] || { [[ "$starts" == */Cockpit.app/Contents/Resources/app/scripts/mac/start.sh ]] && [ ! -f "$starts" ]; }; then
    /bin/bash "$res/app/scripts/mac/install-startup.sh" --remove >/dev/null
    echo "  Removed the login start"
  fi

  # Claude Code's link to this copy
  if command -v claude >/dev/null && [ "$claude_answer" != no ]; then
    if claude mcp get cockpit 2>/dev/null | grep -qF "$res/app/server/mcp.js"; then
      claude mcp remove --scope user cockpit >/dev/null 2>&1 && echo "  Disconnected Claude Code"
    fi
    "$node" "$res/app/scripts/claude-setup.mjs" remove-hook --only "$res/app" >/dev/null 2>&1 || true
  fi

  # its window and its server, by either path to it (the app itself sees the one with links followed, /private/var
  # for /var). Compared as text: a path may hold anything.
  local pid cmd real
  real="$(cd "$app" && pwd -P)"
  ps -axo pid=,command= | while read -r pid cmd; do
    case "$cmd" in
      "$app/Contents/MacOS/Cockpit" | "$app/Contents/MacOS/Cockpit "* | "$node" | "$node "* | \
        "$real/Contents/MacOS/Cockpit" | "$real/Contents/MacOS/Cockpit "* | "$real/Contents/Resources/runtime/node" | "$real/Contents/Resources/runtime/node "*) kill "$pid" 2>/dev/null || true ;;
    esac
  done

  rm -rf "$app"
  echo "  Removed Cockpit.app"
  echo
  echo "Cockpit is removed. Your notes and board are still in ~/.cockpit and Documents/Cockpit."
}
main "$@"
exit
