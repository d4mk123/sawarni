@echo off
rem Opens Sawarni in its own app window (not a browser tab).
rem Optional: start-sawarni.bat 5050  to use another port.
cd /d "%~dp0"
set PORT=%1
if "%PORT%"=="" set PORT=5000
start "" powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0launcher.ps1" -Port %PORT%
