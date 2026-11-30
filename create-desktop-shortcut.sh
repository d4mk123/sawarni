#!/usr/bin/env bash
# Adds Sawarni to your Linux application menu, and to your Desktop if you have one.
set -eu
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
chmod +x "$ROOT/start-sawarni.sh"

APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$APPS"
ENTRY="$APPS/sawarni.desktop"
cat >"$ENTRY" <<EOF
[Desktop Entry]
Type=Application
Name=Sawarni
Comment=Offline Excalidraw whiteboard
Exec="$ROOT/start-sawarni.sh"
Path=$ROOT
Icon=$ROOT/sawarni.png
Terminal=false
Categories=Graphics;Office;
StartupWMClass=Sawarni
EOF
chmod +x "$ENTRY"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" >/dev/null 2>&1 || true
echo "Added Sawarni to the application menu: $ENTRY"

DESKTOP_DIR="$(command -v xdg-user-dir >/dev/null 2>&1 && xdg-user-dir DESKTOP || echo "$HOME/Desktop")"
if [ -d "$DESKTOP_DIR" ]; then
  cp "$ENTRY" "$DESKTOP_DIR/sawarni.desktop"
  chmod +x "$DESKTOP_DIR/sawarni.desktop"
  # GNOME: mark the launcher as trusted so it opens on double-click.
  command -v gio >/dev/null 2>&1 && gio set "$DESKTOP_DIR/sawarni.desktop" metadata::trusted true 2>/dev/null || true
  echo "Added a Sawarni icon to your Desktop: $DESKTOP_DIR/sawarni.desktop"
fi
