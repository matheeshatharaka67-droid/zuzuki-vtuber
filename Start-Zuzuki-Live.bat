@echo off
title Zuzuki 3D AI VTuber - Live Launcher
cd /d "%~dp0"

echo Starting Zuzuki Backend (Port 8000)...
start "Zuzuki Backend" /min cmd /k "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000"

timeout /t 2 /nobreak >nul

echo Starting Zuzuki Frontend (Port 5173)...
start "Zuzuki Frontend" /min cmd /k "cd /d "%~dp0frontend" && npm.cmd run dev"

timeout /t 2 /nobreak >nul

start "" "http://localhost:5173"

echo.
echo ============================================================
echo   Starting Cloudflare Public Tunnel...
echo   Copy the https://xxxx.trycloudflare.com URL shown below!
echo   OBS Overlay URL: https://xxxx.trycloudflare.com/?mode=overlay^&channel=demo
echo ============================================================
echo.

"%~dp0cloudflared.exe" tunnel --no-autoupdate --url http://localhost:5173
pause
