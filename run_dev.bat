@echo off
setlocal
set "ROOT=%~dp0"
set "PY=C:/Users/myages206/.workbuddy/binaries/python/envs/default/Scripts/python.exe"
if not exist "%PY%" (
  echo Python venv not found. Use dist\TyporaLite.exe instead.
  pause
  exit /b 1
)
start "" "%PY%" "%ROOT%app\main.py" %*
