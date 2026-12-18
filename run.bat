@echo off
setlocal
set "ROOT=%~dp0"
if exist "%ROOT%dist\TyporaLite.exe" (
  start "" "%ROOT%dist\TyporaLite.exe" %*
) else (
  echo dist\TyporaLite.exe not found, run build first.
  pause
)
