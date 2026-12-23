; ═══ Installateur NSIS — Orbis (édition Bureau) ═══
; Compilation (une fois makensis installé) :
;   makensis installer\Orbis.nsi
; Produit : installer\Orbis-Setup-<version>.exe
; Prérequis : desktop-dist/ assemblé (scripts\build-desktop.cjs) + installer\app.ico

!define APPNAME "Orbis - Gestion immobilere"
!define COMPANY "Editeur"
!define INSTALLER_NAME "Orbis-Setup"
!define MAINAPP "launcher.bat"
!define UNINSTALL "uninstall.exe"

Name "${APPNAME}"
OutFile "${INSTALLER_NAME}.exe"
InstallDir "$LOCALAPPDATA\Orbis\app"
InstallDirRegKey HKCU "Software\Orbis" "InstallDir"
RequestExecutionLevel user
Icon "app.ico"
UninstallIcon "app.ico"

Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section "Installation"
  SetOutPath "$INSTDIR"
  ; Bundle principal
  File /r "..\desktop-dist\next-service-dist"
  File /r "..\desktop-dist\node_modules"
  File /r "..\desktop-dist\prisma"
  File "..\desktop-dist\prestart.cjs"
  File "..\desktop-dist\launcher.bat"
  File "..\desktop-dist\VERSION"
  File "..\desktop-dist\update-server.txt"
  File "app.ico"

  ; Raccourcis
  CreateDirectory "$SMPROGRAMS\Orbis"
  CreateShortCut "$SMPROGRAMS\Orbis\Orbis.lnk" "$INSTDIR\${MAINAPP}" "" "$INSTDIR\app.ico"
  CreateShortCut "$DESKTOP\Orbis.lnk" "$INSTDIR\${MAINAPP}" "" "$INSTDIR\app.ico"

  ; Désinstalleur enregistré
  WriteUninstaller "$INSTDIR\${UNINSTALL}"
  WriteRegStr HKCU "Software\Orbis" "InstallDir" $INSTDIR
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbis" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbis" "UninstallString" "$INSTDIR\${UNINSTALL}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbis" "DisplayIcon" "$INSTDIR\app.ico"
SectionEnd

Section "Uninstall"
  ; Les DONNEES ($APPDATA\Orbis\data) sont volontairement conservées
  Delete "$DESKTOP\Orbis.lnk"
  Delete "$SMPROGRAMS\Orbis\Orbis.lnk"
  RMDir "$SMPROGRAMS\Orbis"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbis"
  DeleteRegKey HKCU "Software\Orbis"
SectionEnd
