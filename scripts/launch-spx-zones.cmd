@echo off
setlocal
chcp 65001 >nul
node "%~dp0export-spx-zones.cjs" %*
set "SPX_ZONE_EXIT=%errorlevel%"
if "%~1"=="" pause
exit /b %SPX_ZONE_EXIT%
