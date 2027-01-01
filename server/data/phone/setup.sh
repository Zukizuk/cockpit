# Cockpit on my phone. Run this on your server, signed in with an account that can use sudo. Run again, it changes nothing.
sudo bash <<'COCKPIT-SETUP'
# An account of its own takes in the boards (docs/phone.md): it has no password, and its key runs one script and nothing
# else. The script and the key belong to root, so that account can only write in its data folder; no other account but
# root can look in there. Nothing else on the server is touched.
set -eu
umask 022
main() {
  who=cockpit-phone
  at=/srv/cockpit-phone
  stop() { echo "$1 Nothing was changed." >&2; exit 1; }

  command -v tailscale > /dev/null || stop 'Tailscale is not on this server.'
  [ -x /usr/bin/python3 ] || stop 'There is no /usr/bin/python3 on this server.'
  # (set up there already, tailscale serve would put our folder in its place)
  shows=$(tailscale serve status --json | /usr/bin/python3 -c "
import json, sys
web = (json.loads(sys.stdin.read() or '{}') or {}).get('Web') or {}
print(next((h.get('Path') or h.get('Proxy') or 'something' for site, s in web.items() if site.endswith(':4790') for h in (s.get('Handlers') or {}).values()), ''))")
  case "$shows" in
    '' | "$at"/*) ;;
    *) stop "Tailscale shows $shows on port 4790 already." ;;
  esac
  if id "$who" > /dev/null 2>&1; then
    [ "$(getent passwd "$who" | cut -d: -f6)" = "$at" ] || stop "There is another account called $who."
  elif [ -e "$at" ]; then
    stop "$at is there already, from something else."
  else
    useradd --system --user-group --no-create-home --home-dir "$at" --shell /bin/sh --password '*' "$who"
  fi

  mkdir -p "$at/.ssh" "$at/data/www"
  chown "root:$who" "$at" "$at/.ssh"
  chmod 750 "$at" "$at/.ssh"
  chown "$who:$who" "$at/data" "$at/data/www"
  chmod 700 "$at/data"
  cat > "$at/receive.py" <<'COCKPIT'
__SCRIPT__
COCKPIT
  # (another computer's key, let in before, stays)
  keys="$at/.ssh/authorized_keys"
  others=$(grep -vF '__KEY_ITSELF__' "$keys" 2> /dev/null || true)
  printf '%s\n' ${others:+"$others"} "restrict,command=\"/usr/bin/python3 '$at/receive.py' '$at/data'\" __KEY__" > "$keys"
  chown "root:$who" "$at/receive.py" "$keys"
  chmod 640 "$at/receive.py" "$keys"

  tailscale serve --bg --https=4790 "$at/data/www"
  if sshd -T 2> /dev/null | grep -qi '^allow[ug]'; then
    echo "Your server lets in only the accounts its SSH settings name (AllowUsers or AllowGroups): add $who there."
  fi
  echo 'Your server is ready for your boards.'
}
# (read whole before it starts: what it runs must not take the rest of it for an answer)
main < /dev/null
COCKPIT-SETUP
