#!/bin/bash
# "Send to Cockpit" on Linux (Windows' Send to): puts the files and folders given (or, run from GNOME Files' Scripts
# menu, the ones selected there) on the board. Each is written to ~/.cockpit/inbox as a small JSON file, whole or not
# at all, as send-to.vbs does; Cockpit picks them up and opens a card for each. Then Cockpit comes up.
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
node="$(dirname "$root")/runtime/node"
[ -x "$node" ] || node="${COCKPIT_NODE:-$(command -v node)}"

# GNOME Files passes the selection in NAUTILUS_SCRIPT_SELECTED_FILE_PATHS, one a line; otherwise the arguments
paths=()
if [ $# -gt 0 ]; then
  paths=("$@")
elif [ -n "${NAUTILUS_SCRIPT_SELECTED_FILE_PATHS:-}" ]; then
  while IFS= read -r p; do [ -n "$p" ] && paths+=("$p"); done <<<"$NAUTILUS_SCRIPT_SELECTED_FILE_PATHS"
fi
[ ${#paths[@]} -gt 0 ] || exit 0

data="${COCKPIT_DATA:-$HOME/.cockpit}"
mkdir -p "$data/inbox"
# (Node writes them: it quotes any file name correctly)
"$node" -e '
const fs = require("fs"), path = require("path")
const [inbox, ...paths] = process.argv.slice(1)
paths.forEach((p, i) => {
  const name = `sendto-${Date.now()}-${i}-${Math.floor(Math.random() * 1e5)}`
  const tmp = path.join(inbox, name + ".tmp")
  fs.writeFileSync(tmp, JSON.stringify({ path: path.resolve(p), from: "Send to" }))
  fs.renameSync(tmp, path.join(inbox, name + ".json"))
})' "$data/inbox" "${paths[@]}"

# a Cockpit window already open shows the new cards; otherwise one opens
port="${COCKPIT_PORT:-4790}"
[ -n "${COCKPIT_NO_OPEN:-}" ] || curl -fsS -m 1 "http://127.0.0.1:$port/api/health" 2>/dev/null | grep -q '"windows":[1-9]' || /bin/bash "$here/open.sh"
