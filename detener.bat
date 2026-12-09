@echo off
chcp 65001 >nul
title Detener Generador de Correos

echo ========================================================
echo   Deteniendo el servidor en el puerto 8080...
echo ========================================================
echo.

powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue; if ($c) { $c | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; exit 0 } else { exit 1 }"
if errorlevel 1 goto :libre

echo [OK] El servicio en http://localhost:8080 fue detenido correctamente.
goto :fin

:libre
echo [INFO] No habia ningun servidor activo en el puerto 8080.

:fin
echo.
ping 127.0.0.1 -n 4 >nul
exit /b 0
