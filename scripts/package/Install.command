#!/bin/bash
# Double-click to install Cockpit (or update it): Terminal opens and runs install.sh, beside this file.
/bin/bash "$(dirname "$0")/install.sh" "$@"
code=$?
echo
read -r -p 'Press Return to close this window. ' _
exit "$code"
