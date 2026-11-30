#!/bin/bash
# Cockpit's one-line install on a Mac. Open Terminal (Spotlight: Terminal) and paste:
#
#   curl -fsSL https://raw.githubusercontent.com/Zukizuk/cockpit/main/scripts/package/get.sh | bash
#
# It finds the newest release's zip for this Mac (Apple silicon or Intel), downloads it, checks it against the
# SHA-256 GitHub publishes for it, unzips it to a temp folder and runs the installer in it (install.sh). Files fetched
# this way carry no "came from the internet" mark, so macOS doesn't stop to ask about them, as it does for a zip from
# the browser. Running it again updates Cockpit. Options for the installer go after `bash -s --`, for example
# `| bash -s -- --claude no`.
#
# (All in a function, so nothing runs until the whole script has arrived.)
main() {
  set -euo pipefail
  # the newest releases: the latest one that has a zip for this Mac (one just published may not have it yet)
  local api="${COCKPIT_RELEASES_API:-https://api.github.com/repos/Zukizuk/cockpit/releases?per_page=10}"
  # over HTTPS only (a test's stand-in release may be a file)
  local proto='=https'
  [ -n "${COCKPIT_RELEASES_API:-}" ] && proto='=https,file'
  # an Intel copy of Terminal on Apple silicon (Rosetta) still gets the Apple silicon one
  local arch=x64
  if [ "$(uname -m)" = arm64 ] || [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then arch=arm64; fi

  work="$(mktemp -d "${TMPDIR:-/tmp}/cockpit-setup.XXXXXX")"
  trap 'rm -rf "$work"' EXIT
  echo
  echo 'Finding the latest Cockpit...'
  curl -fsSL --proto "$proto" --proto-redir "$proto" --max-time 30 -o "$work/release.json" "$api" || fail "Couldn't reach GitHub to find the latest release. Nothing was installed."
  # read with JavaScript for Automation, which every Mac has: tag, then name, url and digest of this Mac's zip, from
  # the newest release (not a draft or pre-release) that has one
  local found
  found="$(/usr/bin/osascript -l JavaScript - "$work/release.json" "$arch" <<'JS'
ObjC.import('Foundation')
function run([file, arch]) {
  const text = $.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, null).js
  const json = JSON.parse(text)
  const releases = (Array.isArray(json) ? json : [json]).filter(r => !r.draft && !r.prerelease)
  const want = new RegExp(`^Cockpit-[A-Za-z0-9._-]+-mac-${arch}\\.zip$`)
  const has = r => (r.assets || []).find(x => want.test(x.name))
  const r = releases.find(has) || releases[0] || {}
  const a = has(r)
  return [r.tag_name || '', a ? a.name : '', a ? a.browser_download_url : '', a ? a.digest || '' : '', (releases[0] || {}).tag_name || ''].join('\n')
}
JS
)" || fail "The latest release couldn't be read. Nothing was installed."
  local tag name url digest newest
  { read -r tag; read -r name; read -r url; read -r digest; read -r newest; } <<<"$found" || true
  [ -n "$name" ] || fail "The latest release (${tag:-?}) has no Mac download for this Mac ($arch) yet. Nothing was installed; try again later."
  [[ "$name" == */* || "$name" == .* ]] && fail "The release's file name ($name) isn't one Cockpit uses. Nothing was installed."
  local want="${digest#sha256:}"
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "The release publishes no checksum for $name, so it wasn't installed."

  [ -n "$newest" ] && [ "$newest" != "$tag" ] && echo "The newest release ($newest) has no Mac download yet, so this installs $tag. Run this again later for $newest."
  echo "Downloading Cockpit $tag..."
  curl -fL --proto "$proto" --proto-redir "$proto" --progress-bar --max-time 900 -o "$work/$name" "$url" || fail "The download didn't finish. Nothing was installed; try again."
  [ "$(shasum -a 256 "$work/$name" | cut -d' ' -f1)" = "$want" ] || fail "The download doesn't match the release (checksum). Nothing was installed; try again."
  echo 'Unzipping...'
  /usr/bin/ditto -x -k "$work/$name" "$work"

  # the installer's questions (Claude Code) are answered in this Terminal: through it, as this script came in on stdin
  if [ -t 0 ]; then
    /bin/bash "$work/Cockpit/install.sh" "$@"
  elif (exec </dev/tty) 2>/dev/null; then
    /bin/bash "$work/Cockpit/install.sh" "$@" </dev/tty
  else
    /bin/bash "$work/Cockpit/install.sh" "$@" </dev/null
  fi
}
fail() {
  echo "$1" >&2
  exit 1
}
main "$@"
