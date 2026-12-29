#!/usr/bin/env bash
set -euo pipefail

# Build a clean extension bundle suitable for extensions.gnome.org submission.
ROOT="$(cd "$(dirname "$0")" && pwd)"
UUID="prayer-times@othmane"
STAGE="$(mktemp -d)"
OUT="$ROOT/$UUID.zip"
trap 'rm -rf "$STAGE"' EXIT

rm -f "$OUT"
cp -r "$ROOT/$UUID" "$STAGE/$UUID"
rm -f "$STAGE/$UUID/schemas/gschemas.compiled"
find "$STAGE/$UUID" -depth -name '.*' -exec rm -rf {} +

(cd "$STAGE" && zip -q -r "$OUT" "$UUID")
echo "Created $OUT"
unzip -l "$OUT"
