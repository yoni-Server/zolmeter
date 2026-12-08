@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Zolmeter
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Opening download page...
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
node server.js
pause
