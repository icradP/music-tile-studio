@echo off
setlocal
cd /d "%~dp0"
set PORT=4173
echo Star Tiles - http://127.0.0.1:4173/
node server.js
if errorlevel 1 pause
