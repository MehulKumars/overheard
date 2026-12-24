@echo off
title Overheard on Reddit
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Overheard needs Node.js, which is free. Its website is opening now.
  echo Install it, then double-click this file again.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)
node start.mjs
echo.
pause
