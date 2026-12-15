@echo off
title Zuzuki 3D AI VTuber - Live Launcher
cd /d "%~dp0"

echo Cleaning up any previous Zuzuki processes...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8000 " ^| findstr LISTENING') do taskkill /F /PID %%a >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":5173 " ^| findstr LISTENING') do taskkill /F /PID %%a >nul 2>&1
taskkill /F /IM cloudflared.exe >nul 2>&1

echo Starting Zuzuki Backend (Port 8000)...
start "Zuzuki Backend" /min cmd /k "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000"

timeout /t 2 /nobreak >nul

echo Starting Zuzuki Frontend (Port 5173)...
start "Zuzuki Frontend" /min cmd /k "cd /d "%~dp0frontend" && (if not exist dist call npm.cmd run build) && npx.cmd vite preview --host 0.0.0.0 --port 5173"

timeout /t 3 /nobreak >nul

start "" "http://localhost:5173"

echo.
echo ============================================================
echo   Starting Cloudflare Public Tunnel...
echo   Dashboard eke Get Link / Copy click karanna!
echo ============================================================
echo.

"%~dp0cloudflared.exe" tunnel --no-autoupdate --protocol http2 --metrics 127.0.0.1:20241 --url http://localhost:5173
pause
