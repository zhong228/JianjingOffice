; Keeps the jianjingoffice command line (resources\cli, holding jianjingoffice.cmd and the
; extension-less jianjingoffice for Git Bash) on the installing user's PATH for the
; lifetime of the install. The value is read and written unexpanded
; (REG_EXPAND_SZ) so entries such as %USERPROFILE%\bin survive, and Explorer
; is told about the change so terminals opened afterwards see it.
; electron-builder compiles the script twice (the second pass, with
; BUILD_UNINSTALLER, only produces the uninstaller); an unreferenced function
; in either pass is a warning makensis treats as an error, hence the guards.
!include "WinMessages.nsh"
!include "StrFunc.nsh"
!include "nsProcess.nsh"

; Broadcast Environment changes with SMTO_ABORTIFHUNG (matching
; packages/cli/src/install.ts) so hung top-level windows elsewhere on the
; desktop cannot stall install or uninstall for minutes (NSIS's built-in
; SendMessage /TIMEOUT uses SMTO_NORMAL, which waits out the full timeout
; sequentially for every unresponsive window).
!ifndef SMTO_ABORTIFHUNG
  !define SMTO_ABORTIFHUNG 0x0002
!endif
!macro JianjingOfficeBroadcastEnvironmentChange
  System::Call 'user32::SendMessageTimeoutW(p ${HWND_BROADCAST}, i ${WM_WININICHANGE}, p 0, w "Environment", i ${SMTO_ABORTIFHUNG}, i 5000, p 0)'
!macroend

!macro JianjingOfficeKillHelper NAME
  ${nsProcess::FindProcess} "${NAME}" $R0
  ${if} $R0 == 0
    ${nsProcess::KillProcess} "${NAME}" $R0
    Sleep 300
  ${endIf}
!macroend

; electron-builder's stock CHECK_APP_RUNNING runs powershell.exe via nsExec
; (CREATE_NEW_CONSOLE + SW_HIDE); Windows Terminal as default host ignores
; SW_HIDE, so every silent update flashed a PowerShell window. nsProcess does
; the same work in-process. Used by both the installer and the uninstaller.
!macro customCheckAppRunning
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${if} $R0 == 0
    ${if} ${isUpdated}
      ; let the app finish quitting on its own
      Sleep 1000
      Goto jianjingofficeStopApp
    ${endIf}
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK jianjingofficeStopApp
    Quit

    jianjingofficeStopApp:
    DetailPrint "$(appClosing)"
    ${nsProcess::CloseProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    Sleep 300
    StrCpy $R1 0

    jianjingofficeWaitLoop:
      IntOp $R1 $R1 + 1
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
      ${if} $R0 == 0
        Sleep 1000
        ${nsProcess::KillProcess} "${APP_EXECUTABLE_FILENAME}" $R0
        ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
        ${if} $R0 == 0
          DetailPrint `Waiting for "${PRODUCT_NAME}" to close.`
          Sleep 2000
        ${else}
          Goto jianjingofficeAppClosed
        ${endIf}
      ${else}
        Goto jianjingofficeAppClosed
      ${endIf}
      ${if} $R1 > 1
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY jianjingofficeWaitLoop
        Quit
      ${else}
        Goto jianjingofficeWaitLoop
      ${endIf}
    jianjingofficeAppClosed:
  ${endIf}
  ; the stock macro closed every process under $INSTDIR; a killed app can
  ; orphan its helpers, which keep their binaries locked
  !insertmacro JianjingOfficeKillHelper "xlsx-sidecar.exe"
  !insertmacro JianjingOfficeKillHelper "win-ocr.exe"
  ${nsProcess::Unload}
  !ifndef BUILD_UNINSTALLER
    !insertmacro JianjingOfficeBeginStagedUpdate
  !endif
!macroend

; A silent update installs into a sibling folder and swaps it in with two
; renames once complete. The template's own order removes the old version
; first, so an update cut short left no app at all (jianjingoffice#3324).
; The elevated instance of a per-machine install skips this hook and keeps the
; template's order.
!define JIANJINGOFFICE_STAGING_SUFFIX ".update"
!define JIANJINGOFFICE_RETIRED_SUFFIX ".previous"

!ifndef BUILD_UNINSTALLER
Var jianjingofficeStagedFrom
Var jianjingofficeOldUninstall
Var jianjingofficeOldQuietUninstall
Var jianjingofficeOldVersion
Var jianjingofficeOldIcon
Var jianjingofficeOldName
!ifdef UNINSTALL_REGISTRY_KEY_2
Var jianjingofficeOldUninstall2
!endif
!endif

!macro JianjingOfficeBeginStagedUpdate
  ${if} $jianjingofficeStagedFrom == ""
  ${andIf} ${isUpdated}
  ${andIf} ${Silent}
  ${andIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    RMDir /r "$INSTDIR${JIANJINGOFFICE_STAGING_SUFFIX}"
    RMDir /r "$INSTDIR${JIANJINGOFFICE_RETIRED_SUFFIX}"
    ClearErrors
    CreateDirectory "$INSTDIR${JIANJINGOFFICE_STAGING_SUFFIX}"
    ${ifNot} ${Errors}
    ${andIfNot} ${FileExists} "$INSTDIR${JIANJINGOFFICE_RETIRED_SUFFIX}\*.*"
      ReadRegStr $jianjingofficeOldUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      ReadRegStr $jianjingofficeOldQuietUninstall SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString
      ReadRegStr $jianjingofficeOldVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
      ReadRegStr $jianjingofficeOldIcon SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon
      ReadRegStr $jianjingofficeOldName SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayName
      ; the template removes no old version when it finds no UninstallString
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      !ifdef UNINSTALL_REGISTRY_KEY_2
        ReadRegStr $jianjingofficeOldUninstall2 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
        DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      !endif
      StrCpy $jianjingofficeStagedFrom "$INSTDIR"
      StrCpy $INSTDIR "$INSTDIR${JIANJINGOFFICE_STAGING_SUFFIX}"
    ${endIf}
    ClearErrors
  ${endIf}
!macroend

!macro customUnInstallCheck
  ${if} $jianjingofficeStagedFrom != ""
    ClearErrors
    ${if} $jianjingofficeOldUninstall != ""
      WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$jianjingofficeOldUninstall"
    ${endIf}
    !ifdef UNINSTALL_REGISTRY_KEY_2
      ${if} $jianjingofficeOldUninstall2 != ""
        WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString "$jianjingofficeOldUninstall2"
      ${endIf}
    !endif
  ${elseIfNot} ${Errors}
  ${andIf} $R0 != 0
    ; the template's own check, which defining this macro replaces
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    SetErrorLevel 2
    Quit
  ${endIf}
!macroend

; the template wrote these with the staging folder's path
!macro JianjingOfficePointRegistryAtInstallDir
  StrCpy $INSTDIR "$jianjingofficeStagedFrom"
  !insertmacro registryAddInstallInfo
  !ifmacrodef registerFileAssociations
    !insertmacro registerFileAssociations
  !endif
!macroend

!macro JianjingOfficeAbandonStagedUpdate
  ${if} $jianjingofficeOldUninstall != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString "$jianjingofficeOldUninstall"
  ${endIf}
  ${if} $jianjingofficeOldQuietUninstall != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" QuietUninstallString "$jianjingofficeOldQuietUninstall"
  ${endIf}
  ${if} $jianjingofficeOldVersion != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion "$jianjingofficeOldVersion"
  ${endIf}
  ${if} $jianjingofficeOldIcon != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayIcon "$jianjingofficeOldIcon"
  ${endIf}
  ${if} $jianjingofficeOldName != ""
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayName "$jianjingofficeOldName"
  ${endIf}
  SetOutPath $TEMP
  RMDir /r "$jianjingofficeStagedFrom${JIANJINGOFFICE_STAGING_SUFFIX}"
  SetErrorLevel 2
!macroend

!macro JianjingOfficeFinishStagedUpdate
  ${if} $jianjingofficeStagedFrom != ""
    !insertmacro JianjingOfficePointRegistryAtInstallDir
    ; the installer's working directory is the staging folder; leave it or the rename fails
    SetOutPath $TEMP
    ${if} ${FileExists} "$jianjingofficeStagedFrom${JIANJINGOFFICE_STAGING_SUFFIX}\${APP_EXECUTABLE_FILENAME}"
    ${andIf} ${FileExists} "$jianjingofficeStagedFrom${JIANJINGOFFICE_STAGING_SUFFIX}\resources\app.asar"
      StrCpy $R1 0
      jianjingofficeSwapRetry:
        IntOp $R1 $R1 + 1
        ClearErrors
        Rename "$jianjingofficeStagedFrom" "$jianjingofficeStagedFrom${JIANJINGOFFICE_RETIRED_SUFFIX}"
        ${if} ${Errors}
          ${if} $R1 < 5
            Sleep 1000
            Goto jianjingofficeSwapRetry
          ${endIf}
          ${if} ${isForceRun}
            MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" IDRETRY jianjingofficeSwapRetry
          ${endIf}
          !insertmacro JianjingOfficeAbandonStagedUpdate
        ${else}
          ClearErrors
          Rename "$jianjingofficeStagedFrom${JIANJINGOFFICE_STAGING_SUFFIX}" "$jianjingofficeStagedFrom"
          ${if} ${Errors}
            Rename "$jianjingofficeStagedFrom${JIANJINGOFFICE_RETIRED_SUFFIX}" "$jianjingofficeStagedFrom"
            !insertmacro JianjingOfficeAbandonStagedUpdate
          ${else}
            RMDir /r "$jianjingofficeStagedFrom${JIANJINGOFFICE_RETIRED_SUFFIX}"
          ${endIf}
        ${endIf}
    ${else}
      ${if} ${isForceRun}
        MessageBox MB_OK|MB_ICONEXCLAMATION "$(decompressionFailed)"
      ${endIf}
      !insertmacro JianjingOfficeAbandonStagedUpdate
    ${endIf}
    ClearErrors
    SetOutPath $INSTDIR
    ; chosen by the template while $INSTDIR was the staging folder
    ${if} ${FileExists} "$newStartMenuLink"
      StrCpy $launchLink "$newStartMenuLink"
    ${else}
      StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${endIf}
    StrCpy $jianjingofficeStagedFrom ""
  ${endIf}
!macroend

; an update cut short between its two renames leaves the app under the retired name
!macro customInit
  ; a killed update can leave the staging folder recorded as the install location
  Push $R0
  StrLen $R0 "${JIANJINGOFFICE_STAGING_SUFFIX}"
  StrCpy $R0 "$INSTDIR" "" -$R0
  ${if} $R0 == "${JIANJINGOFFICE_STAGING_SUFFIX}"
    StrLen $R0 "${JIANJINGOFFICE_STAGING_SUFFIX}"
    StrCpy $R0 "$INSTDIR" -$R0
    ; a folder the user named that way has no install next to it
    ${if} ${FileExists} "$R0\${APP_EXECUTABLE_FILENAME}"
    ${orIf} ${FileExists} "$R0${JIANJINGOFFICE_RETIRED_SUFFIX}\${APP_EXECUTABLE_FILENAME}"
      StrCpy $INSTDIR "$R0"
    ${endIf}
  ${endIf}
  Pop $R0
  ${ifNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${andIf} ${FileExists} "$INSTDIR${JIANJINGOFFICE_RETIRED_SUFFIX}\${APP_EXECUTABLE_FILENAME}"
    RMDir "$INSTDIR"
    Rename "$INSTDIR${JIANJINGOFFICE_RETIRED_SUFFIX}" "$INSTDIR"
    ClearErrors
  ${endIf}
!macroend

!define JIANJINGOFFICE_PATH_MAX 7900
!define JIANJINGOFFICE_CAPABILITIES "Software\${PRODUCT_NAME}\Capabilities"
!define JIANJINGOFFICE_FILE_EXTS "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts"

; Scope templates to our ProgIDs (electron-builder uses fileAssociations.name).
; A shared .ext\ShellNew would overwrite Office/WPS templates. OOXML files
; must be copied from valid packages, never created with NullFile.
!macro JianjingOfficeRegisterShellNew EXT PROGID
  WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}\ShellNew" "FileName" "$INSTDIR\resources\shell-new\blank.${EXT}"
!macroend

!macro JianjingOfficeUnregisterShellNew EXT PROGID
  ; Only remove our own registration, including when uninstalling for an update.
  ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}\ShellNew" "FileName"
  ${If} $0 == "$INSTDIR\resources\shell-new\blank.${EXT}"
    DeleteRegKey SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}\ShellNew"
    DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.${EXT}\${PROGID}"
  ${EndIf}
!macroend

; A choice made by browsing to the exe while our document types were missing is
; stored as the type-less Applications\<exe> class, which shows the app icon for
; every file type (jianjingoffice#3199). Dropping it lets Windows fall back to the
; extension's default, which is our document type.
!macro JianjingOfficeDropGenericChoice USER_KEY EXT PROGID
  ReadRegStr $R6 HKU "${USER_KEY}\${JIANJINGOFFICE_FILE_EXTS}\${EXT}\UserChoiceLatest\ProgId" "ProgId"
  ReadRegStr $R7 HKU "${USER_KEY}\${JIANJINGOFFICE_FILE_EXTS}\${EXT}\UserChoice" "ProgId"
  ; what this user falls back to (their own class default, else the machine's) must be ours
  ReadRegStr $R5 HKU "${USER_KEY}\Software\Classes\${EXT}" ""
  ${If} $R5 == ""
    ReadRegStr $R5 HKLM "Software\Classes\${EXT}" ""
  ${EndIf}
  ${If} $R5 != "${PROGID}"
    StrCpy $R6 "-"
  ${EndIf}
  ${If} $R6 == "Applications\${APP_EXECUTABLE_FILENAME}"
    DeleteRegKey HKU "${USER_KEY}\${JIANJINGOFFICE_FILE_EXTS}\${EXT}\UserChoiceLatest"
    DeleteRegKey HKU "${USER_KEY}\${JIANJINGOFFICE_FILE_EXTS}\${EXT}\UserChoice"
  ${ElseIf} $R6 == ""
  ${AndIf} $R7 == "Applications\${APP_EXECUTABLE_FILENAME}"
    DeleteRegKey HKU "${USER_KEY}\${JIANJINGOFFICE_FILE_EXTS}\${EXT}\UserChoice"
  ${EndIf}
!macroend

; These types stay with the system's own editor or with Office: JianjingOffice is
; offered in Open with (class, icon and OpenWithProgids stay registered) but
; gives back the default the stock association macro just took.
!macro JianjingOfficeOpenWithOnly EXT PROGID SYSTEM_CLASS
  ReadRegStr $R5 SHELL_CONTEXT "Software\Classes\.${EXT}" ""
  ${If} $R5 == "${PROGID}"
    StrCpy $R6 ""
    !if "${SYSTEM_CLASS}" != ""
      EnumRegKey $R6 HKCR "${SYSTEM_CLASS}" 0
    !endif
    ${If} $R6 == ""
      DeleteRegValue SHELL_CONTEXT "Software\Classes\.${EXT}" ""
    ${Else}
      WriteRegStr SHELL_CONTEXT "Software\Classes\.${EXT}" "" "${SYSTEM_CLASS}"
    ${EndIf}
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}\FileAssociations" ".${EXT}" "${PROGID}"
!macroend

!macro JianjingOfficeOpenWithOnlyTypes
  !insertmacro JianjingOfficeOpenWithOnly "txt" "Text Document" "txtfile"
  !insertmacro JianjingOfficeOpenWithOnly "json" "JSON Document" ""
  !insertmacro JianjingOfficeOpenWithOnly "doc" "Word 97-2003 Document" "Word.Document.8"
  !insertmacro JianjingOfficeOpenWithOnly "dot" "Word 97-2003 Template" "Word.Template.8"
  !insertmacro JianjingOfficeOpenWithOnly "ppt" "PowerPoint 97-2003 Presentation" "PowerPoint.Show.8"
  !insertmacro JianjingOfficeOpenWithOnly "vsdx" "Visio Drawing" "Visio.Drawing.15"
  !insertmacro JianjingOfficeOpenWithOnly "vsdm" "Visio Macro-Enabled Drawing" "Visio.DrawingMacroEnabled.15"
!macroend

; Lists JianjingOffice under Settings > Default apps with each extension mapped to
; its document type, for every extension whose default class opens this install.
!macro JianjingOfficeRegisterDefaultApp
  DeleteRegKey SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}"
  WriteRegStr SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}" "ApplicationName" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}" "ApplicationDescription" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "${PRODUCT_NAME}" "${JIANJINGOFFICE_CAPABILITIES}"
  ; before the walk below, which repairs choices only for the defaults we keep
  !insertmacro JianjingOfficeOpenWithOnlyTypes
  StrCpy $R0 0
  jianjingofficeClassLoop:
    EnumRegKey $R1 SHELL_CONTEXT "Software\Classes" $R0
    StrCmp $R1 "" jianjingofficeClassDone
    IntOp $R0 $R0 + 1
    StrCpy $R2 $R1 1
    StrCmp $R2 "." 0 jianjingofficeClassLoop
    ReadRegStr $R3 SHELL_CONTEXT "Software\Classes\$R1" ""
    StrCmp $R3 "" jianjingofficeClassLoop
    ReadRegStr $R4 SHELL_CONTEXT "Software\Classes\$R3\shell\open\command" ""
    StrCmp $R4 '$INSTDIR\${APP_EXECUTABLE_FILENAME} "%1"' jianjingofficeClassOurs
    StrCmp $R4 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"' 0 jianjingofficeClassLoop
    jianjingofficeClassOurs:
    WriteRegStr SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}\FileAssociations" "$R1" "$R3"
    ; every signed-in user: an all-users install may be elevated as another account
    StrCpy $R8 0
    jianjingofficeUserLoop:
      EnumRegKey $R9 HKU "" $R8
      StrCmp $R9 "" jianjingofficeClassLoop
      IntOp $R8 $R8 + 1
      !insertmacro JianjingOfficeDropGenericChoice "$R9" "$R1" "$R3"
      Goto jianjingofficeUserLoop
  jianjingofficeClassDone:
!macroend

; The stock uninstall deletes our classes but leaves each extension's default
; naming them; under HKCU that dead name hides the machine's default (Office).
!macro JianjingOfficeUnregisterDefaultApp
  StrCpy $R0 0
  jianjingofficeReleaseLoop:
    EnumRegValue $R1 SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}\FileAssociations" $R0
    StrCmp $R1 "" jianjingofficeReleaseDone
    IntOp $R0 $R0 + 1
    ReadRegStr $R2 SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}\FileAssociations" "$R1"
    ReadRegStr $R3 SHELL_CONTEXT "Software\Classes\$R1" ""
    StrCmp $R3 $R2 0 jianjingofficeReleaseLoop
    DeleteRegValue SHELL_CONTEXT "Software\Classes\$R1" ""
    Goto jianjingofficeReleaseLoop
  jianjingofficeReleaseDone:
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "${PRODUCT_NAME}"
  DeleteRegKey SHELL_CONTEXT "${JIANJINGOFFICE_CAPABILITIES}"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\${PRODUCT_NAME}"
!macroend

!macro customInstall
  !insertmacro JianjingOfficeFinishStagedUpdate
  Push "$INSTDIR\resources\cli"
  Call JianjingOfficeAddToUserPath
  !insertmacro JianjingOfficeRegisterShellNew "docx" "Word Document"
  !insertmacro JianjingOfficeRegisterShellNew "xlsx" "Excel Workbook"
  !insertmacro JianjingOfficeRegisterShellNew "pptx" "PowerPoint Presentation"
  !insertmacro JianjingOfficeRegisterDefaultApp
  !insertmacro UPDATEFILEASSOC
!macroend

!macro customUnInstall
  Push "$INSTDIR\resources\cli"
  Call un.JianjingOfficeRemoveFromUserPath
  Push $0
  !insertmacro JianjingOfficeUnregisterShellNew "docx" "Word Document"
  !insertmacro JianjingOfficeUnregisterShellNew "xlsx" "Excel Workbook"
  !insertmacro JianjingOfficeUnregisterShellNew "pptx" "PowerPoint Presentation"
  Pop $0
  ; an update registers these again; a failed one must leave the old app's intact
  ${IfNot} ${isUpdated}
    !insertmacro JianjingOfficeUnregisterDefaultApp
  ${EndIf}
  !insertmacro UPDATEFILEASSOC
!macroend

; Privacy notice shown during installation, with an explicit opt-in for
; anonymous usage statistics (off by default) so that no user data is sent
; without the installer or the user choosing to enable it.
!macro customPageAfterChangeDir
  !ifndef BUILD_UNINSTALLER
    Var jianjingOfficePrivacyDialog
    Var jianjingOfficeAnalyticsCheckbox

    Function JianjingOfficePrivacyPage
      nsDialogs::Create 1018
      Pop $jianjingOfficePrivacyDialog
      ${If} $jianjingOfficePrivacyDialog == error
        Abort
      ${EndIf}

      ${NSD_CreateLabel} 0 0 100% 62u "Privacy Notice / 隐私说明$\r$\nJianjingOffice runs locally by default. Cloud sync, AI providers, font downloads and anonymous usage statistics only send data after you explicitly enable them. No document content is sent without your action."
      Pop $0

      ${NSD_CreateLink} 0 68u 100% 14u "Read the full privacy policy (PRIVACY.md)"
      Pop $0
      ${NSD_OnClick} $0 JianjingOfficeOpenPrivacyPolicy

      ${NSD_CreateCheckbox} 0 94u 100% 28u "Send anonymous usage statistics (off by default; changeable in Settings)"
      Pop $jianjingOfficeAnalyticsCheckbox
      nsDialogs::Show
    FunctionEnd

    Function JianjingOfficePrivacyPageLeave
      ${NSD_GetState} $jianjingOfficeAnalyticsCheckbox $0
      ${If} $0 == 1
        FileOpen $1 "$INSTDIR\analytics-opt-in.txt" w
        FileWrite $1 "opt-in$\r$\n"
        FileClose $1
      ${EndIf}
    FunctionEnd

    Function JianjingOfficeOpenPrivacyPolicy
      ExecShell "open" "https://github.com/zhong228/JianjingOffice/blob/main/PRIVACY.md"
    FunctionEnd

    Page custom JianjingOfficePrivacyPage JianjingOfficePrivacyPageLeave
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
${StrStr}

Function JianjingOfficeAddToUserPath
  Exch $0 ; directory
  Push $1
  Push $2
  Push $3
  ReadRegStr $1 HKCU "Environment" "Path"
  StrLen $2 $1
  ; leave an already oversized PATH alone rather than truncate it
  IntCmp $2 ${JIANJINGOFFICE_PATH_MAX} done 0 done
  ${StrStr} $3 ";$1;" ";$0;"
  StrCmp $3 "" 0 done
  StrCmp $1 "" 0 +3
    StrCpy $1 "$0"
    Goto write
  StrCpy $1 "$1;$0"
write:
  WriteRegExpandStr HKCU "Environment" "Path" $1
  !insertmacro JianjingOfficeBroadcastEnvironmentChange
done:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!endif

!ifdef BUILD_UNINSTALLER
${UnStrStr}
${UnStrRep}

Function un.JianjingOfficeRemoveFromUserPath
  Exch $0 ; directory
  Push $1
  Push $2
  ReadRegStr $1 HKCU "Environment" "Path"
  StrCmp $1 "" done
  ${UnStrStr} $2 ";$1;" ";$0;"
  StrCmp $2 "" done
  StrCpy $1 ";$1;"
  ${UnStrRep} $1 $1 ";$0;" ";"
  ; strip the sentinels added above
  StrCpy $1 $1 -1
  StrCpy $1 $1 "" 1
  WriteRegExpandStr HKCU "Environment" "Path" $1
  !insertmacro JianjingOfficeBroadcastEnvironmentChange
done:
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!endif
