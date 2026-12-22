@echo off
setlocal
title Desinstallation de Domaine
echo ═══════════════════════════════════════════
echo   DOMAINE — Desinstallation
echo ═══════════════════════════════════════════
echo.
echo ATTENTION : vos donnees (%APPDATA%\Domaine\data) seront CONSERVEES.
echo Sauvegardez-les d'abord si besoin (Parametres → Sauvegarde).
echo.
set /p CONF="Confirmer la desinstallation (O/N) : "
if /i not "%CONF%"=="O" exit /b 0

rem — Arrêter l'application si elle tourne —
for /f %%P in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do taskkill /F /PID %%P >nul 2>&1

set "DEST=%LOCALAPPDATA%\Domaine\app"
if exist "%DEST%" rmdir /s /q "%DEST%"
del "%USERPROFILE%\Desktop\Domaine.lnk" >nul 2>&1
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Domaine.lnk" >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" /f >nul 2>&1
echo.
echo ✓ Desinstalle. Vos donnees restent dans %APPDATA%\Domaine (supprimez le dossier pour tout effacer).
pause
