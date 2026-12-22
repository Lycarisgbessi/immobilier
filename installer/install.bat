@echo off
setlocal EnableExtensions
title Installation de Domaine

rem ═══ Installateur immédiat — aucune compilation requise ═══
rem Placez ce fichier à la racine du dossier d'installation (contenu du bundle
rem + update-server.txt + license-public-key.txt), puis exécutez-le.

set "SRC=%~dp0"
set "DEST=%LOCALAPPDATA%\Domaine\app"

echo ═══════════════════════════════════════════
echo   DOMAINE — Installation (edition Bureau)
echo ═══════════════════════════════════════════
echo Destination : %DEST%
echo.

if not exist "%SRC%next-service-dist\server.js" (
  echo ✗ Bundle incomplet : next-service-dist\server.js introuvable a cote de install.bat
  pause & exit /b 1
)

rem — URL du serveur de mises a jour (argument 1 ou valeur par defaut) —
if "%~1"=="" (
  set /p UPDATE_URL="URL du serveur de mises a jour de l'editeur [https://updates.exemple.gn] : "
) else (
  set "UPDATE_URL=%~1"
)
if "%UPDATE_URL%"=="" set "UPDATE_URL=https://updates.exemple.gn"

echo.
echo [1/4] Copie des fichiers...
if not exist "%DEST%" mkdir "%DEST%"
robocopy "%SRC%next-service-dist" "%DEST%\next-service-dist" /E /NFL /NDL /NJH /NJS >nul
if exist "%SRC%prisma" robocopy "%SRC%prisma" "%DEST%\prisma" /E /NFL /NDL /NJH /NJS >nul
if exist "%SRC%node_modules" robocopy "%SRC%node_modules" "%DEST%\node_modules" /E /NFL /NDL /NJH /NJS >nul
copy /y "%SRC%prestart.cjs" "%DEST%\" >nul
copy /y "%SRC%launcher.bat" "%DEST%\" >nul
copy /y "%SRC%VERSION" "%DEST%\" >nul 2>&1

echo [2/4] Configuration...
echo %UPDATE_URL%> "%DEST%\update-server.txt"
if exist "%SRC%license-public-key.txt" copy /y "%SRC%license-public-key.txt" "%DEST%\" >nul

echo [3/4] Raccourcis (bureau + menu demarrer)...
set "ICO=%DEST%\app\app.ico"
if exist "%SRC%app.ico" copy /y "%SRC%app.ico" "%DEST%\" >nul && set "ICO=%DEST%\app.ico"
powershell -NoProfile -Command ^
  "$w=New-Object -ComObject WScript.Shell;" ^
  "$d=$w.SpecialFolders('Desktop');$s=$w.CreateShortCut($d+'\Domaine.lnk');" ^
  "$s.TargetPath='%DEST%\launcher.bat';$s.WorkingDirectory='%DEST%';$s.IconLocation='%ICO%';$s.Save();" ^
  "$d=$w.SpecialFolders('StartMenu')+'\Programs';$s=$w.CreateShortCut($d+'\Domaine.lnk');" ^
  "$s.TargetPath='%DEST%\launcher.bat';$s.WorkingDirectory='%DEST%';$s.IconLocation='%ICO%';$s.Save();"
rem — Entrée Ajout/Suppression de programmes (soft uninstall) —
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" /v DisplayName /t REG_SZ /d "Domaine - Gestion immobilere" /f >nul
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" /v DisplayIcon /t REG_SZ /d "%ICO%" /f >nul
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" /v UninstallString /t REG_SZ /d "\"%DEST%\uninstall.bat\"" /f >nul
copy /y "%SRC%uninstall.bat" "%DEST%\" >nul 2>&1

echo [4/4] Termine.
echo.
echo ▶ Lancez « Domaine » depuis le Bureau (ou %DEST%\launcher.bat).
echo ▶ Activez votre licence a la premiere ouverture (cle fournie par l'editeur).
echo ▶ Vos donnees resteront sur cet ordinateur : %%APPDATA%%\Domaine\data
echo.
pause
