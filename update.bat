@echo off
setlocal
set "ROOT=%~dp0"
if not exist "%ROOT%dist\TyporaLite_new.exe" (
  echo TyporaLite_new.exe not found in dist folder.
  pause
  exit /b 1
)
echo Waiting for TyporaLite to close ...
:wait
tasklist /FI "IMAGENAME eq TyporaLite.exe" 2>nul | find /I "TyporaLite.exe" >nul
if not errorlevel 1 (
  timeout /t 1 /nobreak >nul
  goto wait
)
move /Y "%ROOT%dist\TyporaLite_new.exe" "%ROOT%dist\TyporaLite.exe"
if errorlevel 1 (
  echo Update failed. Close TyporaLite and run this file again.
  pause
  exit /b 1
)
echo Updated. Starting TyporaLite ...
start "" "%ROOT%dist\TyporaLite.exe"
