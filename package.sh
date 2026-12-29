#!/usr/bin/env bash
set -euo pipefail

# Build a clean extension bundle suitable for extensions.gnome.org submission.
ROOT="$(cd "$(dirname "$0")" && pwd)"
UUID="prayer-times@othmane"
STAGE="/tmp/opencode/prayer-package"
OUT="$ROOT/$UUID.zip"

mkdir -p /tmp/opencode
rm -rf "$STAGE" "$OUT"
mkdir -p "$STAGE"
cp -r "$ROOT/$UUID" "$STAGE/$UUID"
rm -f "$STAGE/$UUID/schemas/gschemas.compiled"
find "$STAGE/$UUID" -depth -name '.*' -exec rm -rf {} +

(cd "$STAGE" && zip -q -r "$OUT" "$UUID")
echo "Created $OUT"
unzip -l "$OUT"
