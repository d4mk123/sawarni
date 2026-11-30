@echo off
rem Installs the Sawarni skill for Claude Code (optional).
setlocal
cd /d "%~dp0"
set DEST=%USERPROFILE%\.claude\skills\sawarni
if not exist "%DEST%" mkdir "%DEST%"
copy /Y "claude-skill\sawarni\SKILL.md" "%DEST%\SKILL.md" >nul
if errorlevel 1 (
  echo Could not copy the skill. Copy claude-skill\sawarni to %USERPROFILE%\.claude\skills\ by hand.
) else (
  echo Installed the Sawarni skill for Claude Code:
  echo   %DEST%\SKILL.md
  echo Restart Claude Code, then ask it: "draw our login flow in Sawarni"
)
pause
