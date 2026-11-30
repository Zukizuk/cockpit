#!/bin/bash
# Installs Cockpit from this folder (an unpacked Linux release) for the current user. No admin rights (no sudo) needed.
#
#   - copies Cockpit (its server and its own Node) to ~/.local/share/cockpit (or --dir <folder>)
#   - adds Cockpit to the app menu, and a `cockpit` command in ~/.local/bin
#   - starts the server at login (--no-startup skips it): a systemd user service, or the desktop's autostart
#   - adds "Send to Cockpit" to GNOME Files' right-click menu (Scripts)
#   - offers to connect Cockpit to Claude Code, if Claude Code is installed (--claude yes|no to answer up front)
#   - opens Cockpit (--no-open skips it)
#
# Running it again updates an installed copy. Your notes and board are never touched: they live in ~/.cockpit and
# ~/Documents/Cockpit. <install folder>/uninstall.sh takes Cockpit away again.
set -e
from="$(cd "$(dirname "$0")" && pwd)"
dir="${XDG_DATA_HOME:-$HOME/.local/share}/cockpit"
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
[ -f "$from/app/server/index.js" ] && [ -x "$from/runtime/node" ] || { echo "Run this from the unpacked Cockpit folder (app/ and runtime/ should be beside it)." >&2; exit 1; }

mkdir -p "$(dirname "$dir")"
dir="$(cd "$(dirname "$dir")" && pwd)/$(basename "$dir")"
node="$dir/runtime/node"
app="$dir/app"
step() { echo "  $1"; }
echo
echo "Installing Cockpit to $dir"

# an update: stop what runs from the old copy first (its server, Claude's link to it), so it can be replaced
if [ -d "$dir" ]; then
  command -v systemctl >/dev/null 2>&1 && systemctl --user stop cockpit.service >/dev/null 2>&1 || true
  pids="$(ps -eo pid=,args= | awk -v n="$node" 'index($0, n) { print $1 }' | tr '\n' ' ')"
  if [ -n "${pids// /}" ]; then
    kill $pids 2>/dev/null || true
    for _ in $(seq 20); do
      alive=""
      for p in $pids; do kill -0 "$p" 2>/dev/null && alive=1; done
      [ -z "$alive" ] && break
      sleep 0.25
    done
  fi
fi

# copied beside it, then swapped in: a failed copy leaves the old one as it was
new="$(mktemp -d "$(dirname "$dir")/.cockpit-installing.XXXXXX")"
trap 'rm -rf "$new"' EXIT
cp -a "$from/app" "$from/runtime" "$new/"
cp "$from/uninstall.sh" "$new/uninstall.sh"
chmod 755 "$new/uninstall.sh" "$new/runtime/node" "$new"/app/scripts/linux/*.sh
old=""
if [ -e "$dir" ]; then
  old="$(mktemp -d "$(dirname "$dir")/.cockpit-old.XXXXXX")"
  mv "$dir" "$old/"
fi
if ! mv "$new" "$dir"; then
  [ -n "$old" ] && mv "$old/$(basename "$dir")" "$dir" && rmdir "$old"
  exit 1
fi
[ -n "$old" ] && rm -rf "$old"
trap - EXIT
step "Copied Cockpit (with its own Node)"

# the `cockpit` command and the app menu entry
bin="$HOME/.local/bin"
mkdir -p "$bin"
ln -sf "$app/scripts/linux/open.sh" "$bin/cockpit"
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$apps"
icon="$app/web/dist/icons/icon-512.png"
cat >"$apps/cockpit.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Cockpit
Comment=A board for the files, links and notes you're working with, and Claude
Exec="$app/scripts/linux/open.sh"
Icon=$icon
Terminal=false
Categories=Office;Utility;
StartupWMClass=127.0.0.1
EOF
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" >/dev/null 2>&1 || true
step "Added Cockpit to the app menu, and the cockpit command"
case ":$PATH:" in *":$bin:"*) ;; *) step "(~/.local/bin isn't on your PATH yet: log out and in, or open Cockpit from the app menu)" ;; esac

# Send to Cockpit: GNOME Files' Scripts menu
scripts="${XDG_DATA_HOME:-$HOME/.local/share}/nautilus/scripts"
mkdir -p "$scripts"
ln -sf "$app/scripts/linux/send-to.sh" "$scripts/Send to Cockpit"
step "Added Send to Cockpit (right-click in Files > Scripts)"

# the server at login: a systemd user service where there's one, else the desktop's autostart
if [ "$startup" = 1 ]; then
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
    mkdir -p "$units"
    cat >"$units/cockpit.service" <<EOF
[Unit]
Description=Cockpit's server

[Service]
ExecStart="$app/scripts/linux/start.sh" --foreground
Restart=on-failure

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now cockpit.service >/dev/null 2>&1
    step "The server starts at login (systemd user service: cockpit)"
  else
    auto="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
    mkdir -p "$auto"
    cat >"$auto/cockpit-server.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Cockpit server
Exec="$app/scripts/linux/start.sh"
NoDisplay=true
X-GNOME-Autostart-enabled=true
EOF
    /bin/bash "$app/scripts/linux/start.sh"
    step "The server starts at login (the desktop's autostart)"
  fi
fi

ask() { # question, default (y or n) -> yes if the answer is yes; no one to answer is a no
  local answer
  read -r -p "$1" answer || { echo; return 1; }
  if [ -z "$answer" ]; then [ "$2" = y ]; else [[ "$answer" =~ ^[yY] ]]; fi
}
if command -v claude >/dev/null && [ "$claude_answer" != no ]; then
  if [ "$claude_answer" = yes ] || ask '  Connect Claude Code to Cockpit (the show and snippet tools)? [Y/n] ' y; then
    claude mcp remove --scope user cockpit >/dev/null 2>&1 || true
    if claude mcp add --scope user cockpit -- "$node" "$app/server/mcp.js" >/dev/null; then step 'Connected Claude Code'; else step "Couldn't connect Claude Code (claude mcp add failed)"; fi
  fi
  if [ "$claude_answer" = yes ] || ask '  Also list what each Claude turn makes under Outputs? [Y/n] ' y; then
    if "$node" "$app/scripts/claude-setup.mjs" add-hook --node "$node" >/dev/null; then step 'Added the Outputs hook'; else step "Couldn't add the Outputs hook"; fi
  fi
fi

echo
echo "Done. Open Cockpit from your app menu, or run: cockpit"
echo "To remove it: \"$dir/uninstall.sh\" (your notes and board stay)."
[ "$open_it" = 1 ] && /bin/bash "$app/scripts/linux/open.sh"
exit 0
