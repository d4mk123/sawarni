#!/usr/bin/env bash
# Sawarni launcher for Linux.
# Starts the local server (if not already running), waits until it answers, then opens the app
# in its own window (Chromium/Chrome/Edge/Brave "app mode": no tabs, no address bar).
# Closing the window stops the server it started.
#   ./start-sawarni.sh [port]        (default port: 5000)
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${1:-5000}"
URL="http://localhost:${PORT}/"
LOG="$ROOT/server.log"

notify() {
  echo "Sawarni: $1" >&2
  command -v notify-send >/dev/null 2>&1 && notify-send "Sawarni" "$1" || true
}

# Desktop launchers don't load your shell setup, so find Node.js installed with nvm too.
if ! command -v node >/dev/null 2>&1 && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null 2>&1
fi
if ! command -v node >/dev/null 2>&1; then
  notify "Node.js was not found. Install Node.js 18 or newer (see README.md) and try again."
  exit 1
fi

is_up() {
  node -e "fetch('http://127.0.0.1:${PORT}/api/status').then(r=>r.json()).then(j=>process.exit(j.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null
}

# 1. Server: reuse a running Sawarni, otherwise start one in the background.
SERVER_PID=""
stop_server() { if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null; fi; }
trap stop_server EXIT
trap 'exit 130' INT TERM   # Ctrl+C or kill: exit, which runs stop_server
if ! is_up; then
  node "$ROOT/server.js" "$PORT" >"$LOG" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 75); do
    is_up && break
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      notify "The server did not start on port ${PORT}. See $LOG"
      exit 1
    fi
    sleep 0.2
  done
  if ! is_up; then
    notify "The server did not answer on port ${PORT}. See $LOG"
    exit 1
  fi
fi

# 2. Window: a Chromium-based browser in app mode with its own profile, so it is a separate
#    window (not a tab in your normal browser) and this script can wait for it to close.
BROWSER_BIN="${SAWARNI_BROWSER:-}"
if [ -z "$BROWSER_BIN" ]; then
  for b in chromium chromium-browser google-chrome google-chrome-stable microsoft-edge microsoft-edge-stable brave-browser brave; do
    if command -v "$b" >/dev/null 2>&1; then BROWSER_BIN="$b"; break; fi
  done
fi

if [ -n "$BROWSER_BIN" ]; then
  PROFILE="${XDG_DATA_HOME:-$HOME/.local/share}/sawarni/window-profile"
  # Snap-packaged browsers may not write to hidden folders in $HOME: use their own data folder.
  case "$(readlink -f "$(command -v "$BROWSER_BIN")")" in
    /snap/*) PROFILE="$HOME/snap/$(basename "$BROWSER_BIN")/common/sawarni-profile" ;;
  esac
  mkdir -p "$PROFILE"
  "$BROWSER_BIN" --app="$URL" --user-data-dir="$PROFILE" --no-first-run \
    --no-default-browser-check --disable-sync --class=Sawarni --window-size=1400,900 >/dev/null 2>&1
  # If the browser handed off to an already-open Sawarni window, wait for that one to close.
  while pgrep -f -- "--user-data-dir=$PROFILE" >/dev/null 2>&1; do sleep 1; done
else
  # No Chromium-based browser: open the default browser and keep the server running.
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 & fi
  echo "Sawarni: no Chromium-based browser found, so it opens in your default browser: $URL"
  if [ -n "$SERVER_PID" ]; then
    echo "Sawarni is running at $URL - press Ctrl+C here to stop it."
    wait "$SERVER_PID"
  fi
fi
# 3. Window closed: the EXIT trap stops the server this script started.
