@echo off
title Unified Hub — Startup
color 0A

echo ============================================================
echo  Unified Hub — dependency installer
echo ============================================================
echo.

echo [1/3] Installing Python packages...
python -m pip install --quiet --upgrade ^
    eel ^
    websockets ^
    aiortc ^
    mss ^
    opencv-python ^
    Pillow ^
    numpy ^
    pygetwindow ^
    pywin32

echo.
echo [2/3] Verifying WebSocket + WebRTC backend...
python -c "import websockets; import aiortc; print('       [OK] websockets + aiortc ready!')" 2>nul
if errorlevel 1 (
    echo        [WARN] websockets/aiortc verification failed.
    echo        Try: python -m pip install websockets aiortc
)

echo.
echo [3/3] Checking Node.js / Electron...
where npm >nul 2>&1
if errorlevel 1 (
    echo        [ERROR] npm not found! Install Node.js from https://nodejs.org
    pause
    exit /b 1
)

if not exist "node_modules\electron" (
    echo        Installing Electron...
    npm install --no-fund --no-audit
)

echo.
echo ============================================================
echo  Starting Unified Hub  (Electron + Python)
echo ============================================================
echo.

REM Kill any stale Hub instance that may still be holding port 8080
echo Checking for stale Hub processes...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8080 " ^| findstr LISTENING') do (
    echo   Closing old process on port 8080 (PID %%a^)
    taskkill /F /PID %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul

REM Launch via Electron — it spawns Python automatically
npx electron .

echo.
echo Hub exited.
pause