@echo off
setlocal
cd /d "%~dp0"
set PORT=8765
set URL=http://127.0.0.1:%PORT%/

echo ============================================================
echo   RT-20200 Acoustic Environment Monitoring Workbench
echo   Local Server Launcher for Windows 10/11
echo ============================================================
echo.

where py >nul 2>&1
if %errorlevel%==0 (
  echo Starting local server with Python launcher (py -3)...
  start "" "%URL%"
  py -3 -m http.server %PORT% --bind 127.0.0.1
  goto :end
)

where python >nul 2>&1
if %errorlevel%==0 (
  echo Starting local server with Python...
  start "" "%URL%"
  python -m http.server %PORT% --bind 127.0.0.1
  goto :end
)

where npx >nul 2>&1
if %errorlevel%==0 (
  echo Starting local server with npx http-server...
  start "" "%URL%"
  npx --yes http-server -a 127.0.0.1 -p %PORT% -c-1
  goto :end
)

echo [INFO] Python and Node.js were not found.
echo Opening index.html directly (some browsers may restrict microphone access on file://).
start "" "%~dp0index.html"
pause

:end
endlocal
