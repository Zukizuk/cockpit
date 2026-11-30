#!/bin/bash
# Starts Cockpit's server in the background, if it isn't running already (Linux's start-hidden.vbs). The app menu
# entry and the `cockpit` command run it through open.sh; the login start runs it with --foreground, so the server is
# that service's own process. An installed copy brings its own Node (runtime/node beside app/); a clone uses
# COCKPIT_NODE or the Node your shell finds. Says why and exits 1 if there's none.
root="$(cd "$(dirname "$0")/../.." && pwd)"
port="${COCKPIT_PORT:-4790}"

node="$(dirname "$root")/runtime/node"
[ -x "$node" ] || node="${COCKPIT_NODE:-}"
[ -x "$node" ] || node="$(command -v node)"
if [ -z "$node" ]; then
  echo "Cockpit needs Node 20 or later, and none was found. Install it (nodejs.org or your package manager), then open Cockpit again." >&2
  exit 1
fi

cd "$root" || exit 1
if [ "${1:-}" = --foreground ]; then exec "$node" server/index.js; fi
# already up: nothing to do (a second copy would notice too, and exit)
curl -fsS -m 1 "http://127.0.0.1:$port/api/health" 2>/dev/null | grep -q '"app":"cockpit"' && exit 0
# the server writes its own log (server.log in ~/.cockpit)
nohup "$node" server/index.js >/dev/null 2>&1 &
