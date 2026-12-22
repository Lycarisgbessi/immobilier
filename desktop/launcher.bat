@echo off
title Domaine - Gestion immobilere
setlocal EnableExtensions

rem ————— Lanceur « Domaine » (edition Bureau) —————
rem Boucle : prestart (maj en attente + schema SQLite) puis serveur local.
rem Le serveur n'ecoute que sur cette machine (127.0.0.1).

set "ROOT=%~dp0"
set "APPDATA_DIR=%APPDATA%\Domaine"
if not exist "%APPDATA_DIR%\data" mkdir "%APPDATA_DIR%\data"
if not exist "%APPDATA_DIR%\updates" mkdir "%APPDATA_DIR%\updates"

set "DATABASE_URL=file:%APPDATA_DIR:\=/%/data/domaine.db"
set "UPDATES_DIR=%APPDATA_DIR%\updates"
set "DOMAINE_ROOT=%ROOT%"
set "NODE_ENV=production"
set "DISABLE_DEMO_SEED=1"
set "PORT=3000"
set "HOSTNAME=127.0.0.1"

rem — Serveur de mises a jour de l'editeur (fichier modifiable par l'installateur) —
if exist "%ROOT%update-server.txt" (
  set /p UPDATE_SERVER_URL=<"%ROOT%update-server.txt"
)

rem — Licence : cle publique Ed25519 de l'editeur + version courante —
if exist "%ROOT%license-public-key.txt" (
  set /p ACTIVATION_PUBLIC_KEY=<"%ROOT%license-public-key.txt"
)
if exist "%ROOT%VERSION" set /p APP_VERSION_CLIENT=<"%ROOT%VERSION"
set "DESKTOP=1"
set "LICENSE_DIR=%APPDATA_DIR%"

:loop
node "%ROOT%prestart.cjs"

rem — Ouvre le navigateur une seule fois (drapeau dans %APPDATA%) —
if not exist "%APPDATA_DIR%\opened.flag" (
  start "" http://localhost:3000
  echo ouvert > "%APPDATA_DIR%\opened.flag"
)

pushd "%ROOT%next-service-dist"
node server.js
popd

echo.
echo L'application s'est arretee - relance dans 3 secondes (Ctrl+C pour quitter)...
timeout /t 3 /nobreak >nul
goto loop
