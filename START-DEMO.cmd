@echo off
cd /d "%~dp0"
echo Starting Vyapaar Voice demo at http://127.0.0.1:3000
echo Keep this window open while using the app. Press Ctrl+C to stop.
node demo-server.js
pause
