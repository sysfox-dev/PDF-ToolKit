Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "1.0.0"
!endif
!ifndef EXE_PATH
  !define EXE_PATH "..\target\release\pdf-toolkit.exe"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\release\PDF-Toolkit-${APP_VERSION}-win-x64.exe"
!endif
!ifndef ICON_PATH
  !define ICON_PATH "..\icons\icon.ico"
!endif

Name "PDF-Toolkit ${APP_VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\PDF-Toolkit"
InstallDirRegKey HKCU "Software\PDF-Toolkit" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16

!define MUI_ICON "${ICON_PATH}"
!define MUI_UNICON "${ICON_PATH}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\PDF-Toolkit.exe"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  ; Ensure old process exits before replacing
  nsExec::ExecToStack 'taskkill /IM "PDF-Toolkit.exe" /F'
  Pop $0
  Pop $0
  Sleep 250

  SetOutPath "$INSTDIR"
  File "/oname=PDF-Toolkit.exe" "${EXE_PATH}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "Software\PDF-Toolkit" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "DisplayName" "PDF-Toolkit"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "Publisher" "PDF-Toolkit Contributors"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "DisplayIcon" "$INSTDIR\PDF-Toolkit.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit" "NoRepair" 1

  CreateShortCut "$DESKTOP\PDF-Toolkit.lnk" "$INSTDIR\PDF-Toolkit.exe" "" "$INSTDIR\PDF-Toolkit.exe" 0
  CreateDirectory "$SMPROGRAMS\PDF-Toolkit"
  CreateShortCut "$SMPROGRAMS\PDF-Toolkit\PDF-Toolkit.lnk" "$INSTDIR\PDF-Toolkit.exe" "" "$INSTDIR\PDF-Toolkit.exe" 0
  CreateShortCut "$SMPROGRAMS\PDF-Toolkit\卸载 PDF-Toolkit.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0

  ; Auto-launch after silent upgrade
  IfSilent 0 +2
    Exec '"$INSTDIR\PDF-Toolkit.exe"'
SectionEnd

Section "Uninstall"
  nsExec::ExecToStack 'taskkill /IM "PDF-Toolkit.exe" /F'
  Pop $0
  Pop $0
  Delete "$INSTDIR\PDF-Toolkit.exe"
  Delete "$INSTDIR\PDF-Toolkit.exe.old"
  Delete "$INSTDIR\PDF-Toolkit.exe.new"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$DESKTOP\PDF-Toolkit.lnk"
  Delete "$SMPROGRAMS\PDF-Toolkit\PDF-Toolkit.lnk"
  Delete "$SMPROGRAMS\PDF-Toolkit\卸载 PDF-Toolkit.lnk"
  RMDir "$SMPROGRAMS\PDF-Toolkit"
  DeleteRegKey HKCU "Software\PDF-Toolkit"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PDF-Toolkit"
SectionEnd
