@echo off
title ELMNTL Studio
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 24 or newer from https://nodejs.org first. & pause & exit /b 1)
set OPEN_BROWSER=1
set HOST=0.0.0.0
node server/index.js
pause
