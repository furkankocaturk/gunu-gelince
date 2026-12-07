@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Gunu Gelince icin Node.js 20 veya ustu gerekir.
  pause
  exit /b 1
)
set "PORT=4173"
node serve.mjs --open
if errorlevel 1 pause
