#!/bin/bash
# Builds Cockpit.app, the Mac's Start menu entry: an app you open from Launchpad, Spotlight or the Dock.
#
#   make-app.sh <where/Name.app> <open.sh> [<node>]   an app for the copy that open.sh is in (a clone's, for npm run setup:mac)
#
# With the Mac's Swift compiler (it comes with Xcode's Command Line Tools: xcode-select --install) the app is native
# (Cockpit.swift): Cockpit in a window of its own, no browser needed; it starts the server with start.sh beside open.sh.
# Without it, the app runs open.sh, which opens Cockpit in a Chrome or Edge window. COCKPIT_APP=native or script asks
# for one of them (native fails if it can't be built).
#
# <node> is the Node to start the server with when your shell's PATH doesn't have it (nvm, for example, is only set up
# in an interactive shell). An app already at <where/Name.app> is replaced only once the new one is built. The icon
# comes from web/public/icons/icon-512.png.
set -e
app="${1:?usage: make-app.sh <where/Name.app> <open.sh> [<node>]}"
launcher="${2:?usage: make-app.sh <where/Name.app> <open.sh> [<node>]}"
node="${3:-}"
case "$app" in *.app) ;; *) echo "make-app.sh: $app should end in .app" >&2; exit 1 ;; esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
xml() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }
version="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$root/package.json")"
name="$(basename "$app" .app)"
# a second copy (Cockpit (dev)) is an app of its own to macOS, not the same one twice
id=com.zukizuk.cockpit
slug="$(printf '%s' "$name" | tr -cs 'A-Za-z0-9' '-' | sed 's/^-*//; s/-*$//' | tr 'A-Z' 'a-z')"
[ "$name" = Cockpit ] || id="$id.${slug:-copy}"

# built beside it, then swapped in: a failed build leaves the old app as it was
new="$(mktemp -d "$(dirname "$app")/.Cockpit-building.XXXXXX")"
trap 'rm -rf "$new"' EXIT
mkdir -p "$new/Contents/MacOS" "$new/Contents/Resources/cockpit.iconset"

# the app's program: native, built for both kinds of Mac (Apple silicon and Intel) from Cockpit.swift
kind="${COCKPIT_APP:-auto}"
# (swiftc is always in /usr/bin, but without the developer tools it only offers to install them: they're checked first)
if [ "$kind" != script ] && xcode-select -p >/dev/null 2>&1 && xcrun --find swiftc >/dev/null 2>&1; then
  for arch in arm64 x86_64; do
    if ! swiftc -O -swift-version 5 -target "$arch-apple-macos13.0" "$root/scripts/mac/Cockpit.swift" \
      -o "$new/Cockpit-$arch" >"$new/swiftc.log" 2>&1; then
      [ "$kind" = native ] && { cat "$new/swiftc.log" >&2; exit 1; }
      echo "make-app.sh: the native app didn't build (see below); making the browser one instead." >&2
      cat "$new/swiftc.log" >&2
      kind=script
      break
    fi
  done
  if [ "$kind" != script ]; then
    lipo -create "$new/Cockpit-arm64" "$new/Cockpit-x86_64" -output "$new/Contents/MacOS/Cockpit"
    kind=native
  fi
  rm -f "$new/Cockpit-arm64" "$new/Cockpit-x86_64" "$new/swiftc.log"
elif [ "$kind" = native ]; then
  echo "make-app.sh: the native app needs the Mac's Swift compiler: xcode-select --install" >&2
  exit 1
fi

if [ "$kind" = native ]; then
  start="$(cd "$(dirname "$launcher")" && pwd)/start.sh"
  extra="  <key>CockpitStart</key><string>$(xml "$start")</string>
  <key>CockpitNode</key><string>$(xml "$node")</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>"
else
  # a script, so the app stays small and always runs the launcher it was made for
  {
    echo '#!/bin/bash'
    [ -n "$node" ] && printf 'export COCKPIT_NODE=%q\n' "$node"
    printf 'exec /bin/bash %q\n' "$launcher"
  } >"$new/Contents/MacOS/Cockpit"
  # LSUIElement: it only opens Cockpit's window and quits, so it doesn't bounce in the Dock or stay in the app switcher
  extra="  <key>LSUIElement</key><true/>"
fi
chmod 755 "$new/Contents/MacOS/Cockpit"

cat >"$new/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$(xml "$name")</string>
  <key>CFBundleDisplayName</key><string>$(xml "$name")</string>
  <key>CFBundleIdentifier</key><string>$id</string>
  <key>CFBundleExecutable</key><string>Cockpit</string>
  <key>CFBundleIconFile</key><string>cockpit</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$(xml "$version")</string>
  <key>CFBundleVersion</key><string>$(xml "$version")</string>
  <key>NSHighResolutionCapable</key><true/>
$extra
</dict>
</plist>
EOF

# the icon: Cockpit's PNG at the sizes macOS wants, made into an .icns with the Mac's own sips and iconutil
set_dir="$new/Contents/Resources/cockpit.iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$root/web/public/icons/icon-512.png" --out "$set_dir/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  [ "$double" -le 512 ] && sips -z "$double" "$double" "$root/web/public/icons/icon-512.png" --out "$set_dir/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$set_dir" -o "$new/Contents/Resources/cockpit.icns"
rm -rf "$set_dir"

# signed for this Mac only (ad hoc), as macOS expects of an app; not by a developer, so it isn't notarised
if ! codesign --force --sign - "$new" >/dev/null 2>&1; then
  echo "make-app.sh: couldn't sign the app for this Mac (codesign); it may not open." >&2
fi

# the old app moves aside first and comes back if the new one can't take its place
chmod 755 "$new"
old=""
if [ -e "$app" ]; then old="$new.old" && mv "$app" "$old"; fi
if ! mv "$new" "$app"; then
  [ -n "$old" ] && mv "$old" "$app"
  exit 1
fi
[ -n "$old" ] && rm -rf "$old"
trap - EXIT
# Finder and the Dock show the new icon and name straight away
touch "$app"
