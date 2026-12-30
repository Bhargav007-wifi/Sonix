@echo off
title PULSE Launcher
start "PULSE Backend" /min cmd /c "cd /d D:\Antigravity\pulse-player\backend && .venv\Scripts\uvicorn.exe main:app --host 0.0.0.0 --port 8765"
start "PULSE Frontend" /min cmd /c "cd /d D:\Antigravity\pulse-player\frontend && npx vite preview --host 0.0.0.0 --port 5173"
timeout /t 2 /nobreak >nul
start "" chrome --app=http://localhost:5173
