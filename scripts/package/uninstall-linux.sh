#!/bin/bash
# Takes Cockpit away from this Linux user: its login start, its app menu entry and `cockpit` command, Send to Cockpit,
# Claude Code's link to it (when it's this copy's; --claude no leaves it), its server and the app itself. Your notes and
# board stay: they live in ~/.cockpit and ~/Documents/Cockpit. It's in the install folder: <folder>/uninstall.sh.
#
# (All in a function, read before it runs: this file is gone by the end.)
main() {
  set -e
  local dir app node claude_answer=ask
  dir="$(cd "$(dirname "$0")" && pwd)"
  app="$dir/app"
  node="$dir/runtime/node"
  # only ever a Cockpit install: the one this file is in
  if [ ! -f "$app/server/index.js" ] || [ ! -x "$node" ]; then
    echo "uninstall.sh: run the one in Cockpit's install folder (~/.local/share/cockpit/uninstall.sh)" >&2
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
  echo "Removing Cockpit ($dir)"

  local units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/cockpit.service"
  if [ -f "$units" ] && grep -qF "$app/scripts/linux/start.sh" "$units"; then
    systemctl --user disable --now cockpit.service >/dev/null 2>&1 || true
    rm -f "$units"
    systemctl --user daemon-reload >/dev/null 2>&1 || true
    echo "  Removed the login start"
  fi
  local auto="${XDG_CONFIG_HOME:-$HOME/.config}/autostart/cockpit-server.desktop"
  [ -f "$auto" ] && grep -qF "$app/" "$auto" && rm -f "$auto" && echo "  Removed the login start"

  local share="${XDG_DATA_HOME:-$HOME/.local/share}"
  [ -f "$share/applications/cockpit.desktop" ] && grep -qF "$app/" "$share/applications/cockpit.desktop" && rm -f "$share/applications/cockpit.desktop" && echo "  Removed it from the app menu"
  [ "$(readlink "$HOME/.local/bin/cockpit" 2>/dev/null)" = "$app/scripts/linux/open.sh" ] && rm -f "$HOME/.local/bin/cockpit"
  [ "$(readlink "$share/nautilus/scripts/Send to Cockpit" 2>/dev/null)" = "$app/scripts/linux/send-to.sh" ] && rm -f "$share/nautilus/scripts/Send to Cockpit" && echo "  Removed Send to Cockpit"

  if command -v claude >/dev/null && [ "$claude_answer" != no ]; then
    if claude mcp get cockpit 2>/dev/null | grep -qF "$app/server/mcp.js"; then
      claude mcp remove --scope user cockpit >/dev/null 2>&1 && echo "  Disconnected Claude Code"
    fi
    "$node" "$app/scripts/claude-setup.mjs" remove-hook --only "$app" >/dev/null 2>&1 || true
  fi

  # its server, then the folder
  local pids
  pids="$(ps -eo pid=,args= | awk -v n="$node" 'index($0, n) { print $1 }' | tr '\n' ' ')"
  [ -n "${pids// /}" ] && kill $pids 2>/dev/null || true
  rm -rf "$dir"
  echo "  Removed $dir"
  echo
  echo "Done. Your notes and board are still in ~/.cockpit and ~/Documents/Cockpit."
}
main "$@"
