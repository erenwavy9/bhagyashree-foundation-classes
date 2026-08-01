#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Install Node.js and run this file again."
  exit 1
fi
printf '%s\n' "Website: http://localhost:3000" "Admin: http://localhost:3000/admin" "Keep this terminal open."
node server.js
