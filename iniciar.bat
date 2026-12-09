@echo off
chcp 65001 >nul
title Iniciando Generador de Correos
cd /d "%~dp0"

echo ========================================================
echo   Iniciando Generador de Correos en Segundo Plano
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto :sin_node

:: Si ya esta corriendo, solo abrir el navegador
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"
if not errorlevel 1 goto :ya_activo

echo Levantando servidor oculto en segundo plano...
powershell -NoProfile -Command "Start-Process -FilePath 'node' -ArgumentList '\"%~dp0server.js\"' -WorkingDirectory '%~dp0.' -WindowStyle Hidden"

:: Esperar hasta 10 segundos a que el puerto 8080 este listo
powershell -NoProfile -Command "for ($i=0; $i -lt 20; $i++) { if (Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue) { exit 0 }; Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 goto :error_inicio

echo [OK] Servidor corriendo en segundo plano, sin ventana abierta.
goto :abrir

:ya_activo
echo [INFO] El servidor ya se encuentra activo en segundo plano.

:abrir
echo Abriendo http://localhost:8080 en tu navegador...
start "" "http://localhost:8080"
echo.
echo Puedes cerrar esta ventana; el servidor seguira encendido.
echo Para apagarlo usa: detener.bat
ping 127.0.0.1 -n 4 >nul
exit /b 0

:sin_node
echo [ERROR] No se encontro Node.js instalado en esta computadora.
echo Descargalo gratis desde: https://nodejs.org/
echo.
pause
exit /b 1

:error_inicio
echo [ERROR] El servidor no pudo iniciar. Ejecuta "node server.js" en una terminal para ver el error.
echo.
pause
exit /b 1
