@echo off
setlocal
title Desinstallation de Orbis
echo ═══════════════════════════════════════════
echo   ORBIS — Desinstallation
echo ═══════════════════════════════════════════
echo.
echo ATTENTION : vos donnees (%APPDATA%\Orbis\data) seront CONSERVEES.
echo Sauvegardez-les d'abord si besoin (Parametres → Sauvegarde).
echo.
set /p CONF="Confirmer la desinstallation (O/N) : "
if /i not "%CONF%"=="O" exit /b 0

rem — Arrêter l'application si elle tourne —
for /f %%P in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /F /PID %%P >nul 2>&1

set "DEST=%LOCALAPPDATA%\Orbis\app"
if exist "%DEST%" rmdir /s /q "%DEST%"
del "%USERPROFILE%\Desktop\Orbis.lnk" >nul 2>&1
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Orbis.lnk" >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbis" /f >nul 2>&1
echo.
echo ✓ Desinstalle. Vos donnees restent dans %APPDATA%\Orbis (supprimez le dossier pour tout effacer).
pause
