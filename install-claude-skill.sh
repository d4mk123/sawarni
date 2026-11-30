#!/usr/bin/env bash
# Installs the Sawarni skill for Claude Code (optional).
set -eu
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$HOME/.claude/skills/sawarni"
mkdir -p "$DEST"
cp "$ROOT/claude-skill/sawarni/SKILL.md" "$DEST/SKILL.md"
echo "Installed the Sawarni skill for Claude Code: $DEST/SKILL.md"
echo 'Restart Claude Code, then ask it: "draw our login flow in Sawarni"'
