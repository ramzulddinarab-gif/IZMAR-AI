@echo off
cd /d "%~dp0"
node prepare-build.js || goto end
call npm install --save-dev electron-builder@26.0.12 || goto end
call npx electron-builder --win || goto end
echo.
echo Your installer is in the dist folder.
:end
pause
