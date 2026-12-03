#!/usr/bin/env sh
# Start HugoDesk (macOS / Linux):  ./start-hugodesk.sh
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm install --no-fund --no-audit
if [ ! -f hugodesk.json ]; then
  echo "  No hugodesk.json found: looking for a Hugo site in the parent folder."
  echo '  To edit a site somewhere else, copy hugodesk.example.json to hugodesk.json and set "site". See InstallInstructions.md.'
fi
( sleep 1; command -v open >/dev/null && open http://localhost:4321/ || xdg-open http://localhost:4321/ ) >/dev/null 2>&1 &
exec node server.js
