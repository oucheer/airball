@echo off
setlocal EnableExtensions
cd /d "%~dp0"

if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" scripts\stop_all.py
) else (
  echo [AI Air Basketball] .venv not found, stopping processes by port...
  for %%P in (8765 8770 9222) do (
    for /f "tokens=5" %%I in ('netstat -ano ^| findstr ":%%P" ^| findstr LISTENING') do taskkill /PID %%I /F /T >nul 2>&1
  )
)
echo AI Air Basketball stopped.
"%SystemRoot%\System32\timeout.exe" /t 2 /nobreak >nul
