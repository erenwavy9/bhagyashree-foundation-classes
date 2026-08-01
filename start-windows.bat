@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js is not installed.
  echo Install Node.js, then run this file again.
  echo.
  pause
  exit /b 1
)
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
echo Starting Bhagyashree Foundation Classes website...
echo Website: http://localhost:3000
echo Admin:   http://localhost:3000/admin
echo.
echo Keep this window open while using the website.
node server.js
pause
