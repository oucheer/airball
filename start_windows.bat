@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "PY=.venv\Scripts\python.exe"

if not exist "%PY%" (
  echo [AI Air Basketball] .venv not found. Run scripts\bootstrap_windows.ps1 first.
  pause
  exit /b 1
)
if not exist "vision-service\models\hand_landmarker.task" (
  echo [AI Air Basketball] Model files missing. See vision-service\models\MODELS.md or run scripts\bootstrap_windows.ps1.
  pause
  exit /b 1
)
if not exist "logs" mkdir "logs"

echo [AI Air Basketball] Stopping old processes...
"%PY%" scripts\stop_all.py >nul 2>&1

echo [AI Air Basketball] Starting vision service on 127.0.0.1:8765 ...
start "AAB Vision Service" /min cmd /c ""%PY%" -u vision-service\run.py >> logs\vision-service.console.log 2>&1"

"%PY%" scripts\wait_ready.py http://127.0.0.1:8765/health --timeout 45 --json-path models.pose_loaded
if errorlevel 1 (
  echo.
  echo [AI Air Basketball] Vision service failed to start. Recent log:
  if exist logs\vision-service.console.log type logs\vision-service.console.log
  echo.
  echo Full log: logs\vision-service.log
  pause
  exit /b 1
)

echo [AI Air Basketball] Starting desktop client on 127.0.0.1:8770 ...
start "AAB Desktop Client" /min cmd /c ""%PY%" -u desktop-client\main.py >> logs\client.console.log 2>&1"

echo.
echo AI Air Basketball is starting. The desktop app window will appear shortly.
echo   Vision service : http://127.0.0.1:8765  (loopback only)
echo   Desktop client : http://127.0.0.1:8770
echo   Logs           : logs\
echo Close the app window or run stop_windows.bat to stop.
"%SystemRoot%\System32\timeout.exe" /t 3 /nobreak >nul
exit /b 0
