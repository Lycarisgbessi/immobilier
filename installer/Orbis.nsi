; ═══ Installateur NSIS — Domaine (édition Bureau) ═══
; Compilation (une fois makensis installé) :
;   makensis installer\Domaine.nsi
; Produit : installer\Domaine-Setup-<version>.exe
; Prérequis : desktop-dist/ assemblé (scripts\build-desktop.cjs) + installer\app.ico

!define APPNAME "Domaine - Gestion immobilere"
!define COMPANY "Editeur"
!define INSTALLER_NAME "Domaine-Setup"
!define MAINAPP "launcher.bat"
!define UNINSTALL "uninstall.exe"

Name "${APPNAME}"
OutFile "${INSTALLER_NAME}.exe"
InstallDir "$LOCALAPPDATA\Domaine\app"
InstallDirRegKey HKCU "Software\Domaine" "InstallDir"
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
  CreateDirectory "$SMPROGRAMS\Domaine"
  CreateShortCut "$SMPROGRAMS\Domaine\Domaine.lnk" "$INSTDIR\${MAINAPP}" "" "$INSTDIR\app.ico"
  CreateShortCut "$DESKTOP\Domaine.lnk" "$INSTDIR\${MAINAPP}" "" "$INSTDIR\app.ico"

  ; Désinstalleur enregistré
  WriteUninstaller "$INSTDIR\${UNINSTALL}"
  WriteRegStr HKCU "Software\Domaine" "InstallDir" $INSTDIR
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" "UninstallString" "$INSTDIR\${UNINSTALL}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine" "DisplayIcon" "$INSTDIR\app.ico"
SectionEnd

Section "Uninstall"
  ; Les DONNEES ($APPDATA\Domaine\data) sont volontairement conservées
  Delete "$DESKTOP\Domaine.lnk"
  Delete "$SMPROGRAMS\Domaine\Domaine.lnk"
  RMDir "$SMPROGRAMS\Domaine"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Domaine"
  DeleteRegKey HKCU "Software\Domaine"
SectionEnd
