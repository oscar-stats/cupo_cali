@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
    echo Para abrir Cupo Cali, instala Node.js 24 o posterior.
    echo https://nodejs.org/
    pause
    exit /b 1
)
echo Mantén esta ventana abierta mientras usas Cupo Cali.
node server.mjs --abrir
if errorlevel 1 pause
