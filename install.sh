#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
UUID="prayer-times@othmane"
STAGE="$(mktemp -d)"
BUNDLE="$STAGE/$UUID.zip"
trap 'rm -rf "$STAGE"' EXIT

echo "Staging and compiling GSettings schemas..."
cp -r "$ROOT/$UUID" "$STAGE/$UUID"
rm -f "$STAGE/$UUID/schemas/gschemas.compiled"
glib-compile-schemas "$STAGE/$UUID/schemas"

echo "Packaging extension..."
# Zip the folder contents at the root (standard gnome-extensions bundle layout).
(cd "$STAGE/$UUID" && zip -q -r "$BUNDLE" .)

echo "Installing $UUID..."
gnome-extensions disable -q "$UUID" 2>/dev/null || true
gnome-extensions install --force "$BUNDLE"

if gnome-extensions enable -q "$UUID"; then
    echo "Enabled $UUID."
    gnome-extensions info "$UUID"
else
    echo "$UUID is installed, but the running GNOME Shell has not scanned it yet."
    echo "On Wayland, log out and back in, then run: gnome-extensions enable $UUID"
fi
