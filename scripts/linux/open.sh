#!/bin/bash
# Opens Cockpit on Linux: starts the server if it isn't running, waits for it, then opens the board in a window of its
# own (a Chromium-family browser's app mode: Edge, Chrome, Chromium or Brave, the first one there), or in the default
# browser if there's none of those. The app menu entry and the `cockpit` command run this.
here="$(cd "$(dirname "$0")" && pwd)"
port="${COCKPIT_PORT:-4790}"
url="http://127.0.0.1:$port/"

/bin/bash "$here/start.sh" || exit 1
for _ in $(seq 40); do
  curl -fsS -m 1 "${url}api/health" 2>/dev/null | grep -q '"app":"cockpit"' && break
  sleep 0.25
done

for b in microsoft-edge microsoft-edge-stable google-chrome google-chrome-stable chromium chromium-browser brave-browser; do
  if command -v "$b" >/dev/null 2>&1; then
    nohup "$b" --app="$url" >/dev/null 2>&1 &
    exit 0
  fi
done
xdg-open "$url" >/dev/null 2>&1 &
