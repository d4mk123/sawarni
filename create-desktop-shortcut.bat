@echo off
rem Creates a "Sawarni" shortcut on your Desktop that opens the app window.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher.ps1" -CreateShortcut
pause
