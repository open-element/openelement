#!/bin/sh
set -eu
for file in dist/server/index.js dist-public/style.css dist/publish-manifest.json; do
  if [ ! -s "$file" ] || [ ! -r "$file" ]; then
    echo "Incomplete notebook orders build: $file" >&2
    exit 1
  fi
done
exec ./node_modules/.bin/oe start
