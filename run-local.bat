@echo off
cd /d "%~dp0"
title VHUB local
set NO_AUTH=1
set PORT=3000

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install it from https://nodejs.org then run this again.
  pause
  exit /b 1
)

if exist node_modules goto havenode
echo Installing Node packages - first time only...
call npm install --no-audit --no-fund --omit=dev
if errorlevel 1 (
  echo npm install failed.
  pause
  exit /b 1
)
:havenode

if exist .py_ok goto havepy
where python >nul 2>nul
if errorlevel 1 (
  echo Python not found - extraction will not work. Install Python from https://python.org
  goto startnow
)
echo Installing Python packages - first time only...
python -m pip install -q --upgrade -r requirements.txt
python -m playwright install chromium
echo ok> .py_ok
:havepy

:startnow
echo.
echo ===== VHUB running at http://localhost:3000 - no password =====
echo Keep this window open. Close it to stop.
start "" http://localhost:3000
node server.js
echo.
echo Server stopped. See the error above.
pause
