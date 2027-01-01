@echo off
title Production Studio
cd /d "%~dp0"
set COREPACK_ENABLE_DOWNLOAD_PROMPT=0

rem The install needs the internet and is only done when a package is missing.
if exist "node_modules\three\package.json" if exist "node_modules\@fontsource\eb-garamond\package.json" goto run
echo Installing packages. This needs the internet, once.
call corepack pnpm install
if errorlevel 1 goto failed

:run
echo Starting Production Studio. Keep this window open while you use it.
call corepack pnpm dev
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo Something went wrong. Copy the text above and send it to Claude.
pause
exit /b 1
