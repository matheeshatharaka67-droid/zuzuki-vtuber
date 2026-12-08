@echo off
title Zuzuki 3D AI VTuber - Auto-Update & Launch
cd /d "%~dp0"

echo [1/4] Checking GitHub for latest Zuzuki updates...
git pull origin main

echo [2/4] Setting up Python backend environment...
cd /d "%~dp0backend"
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
)
.venv\Scripts\python.exe -m pip install -q -r requirements.txt

echo [3/4] Setting up Frontend...
cd /d "%~dp0frontend"
if not exist "node_modules" (
    call npm.cmd install
)

echo [4/4] Starting Zuzuki Backend & Frontend...
start "Zuzuki Backend" cmd /k "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
timeout /t 2 /nobreak >nul
start "Zuzuki Frontend" cmd /k "cd /d "%~dp0frontend" && npm.cmd run dev"
timeout /t 3 /nobreak >nul

start "" "http://localhost:5173"
echo.
echo Zuzuki is running!
echo OBS Browser Source URL: http://localhost:5173/?mode=overlay^&channel=demo
pause
