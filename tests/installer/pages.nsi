; The pages of the installer in the order electron-builder gives them, around nothing: "installing" writes one file
; into the folder CINNABAR_OUT, and "the app" is a script there. Built and started by pages.mjs.
Unicode true
!addincludedir "${TEMPLATES}\include"
!addincludedir "${TEMPLATES}"
!addplugindir /x86-unicode "${PLUGINS}"
!include LogicLib.nsh
!include StdUtils.nsh
; As electron-builder writes them for each switch.
!macro _isUpdated _a _b _t _f
  ${StdUtils.TestParameter} $R9 "updated"
  StrCmp "$R9" "true" `${_t}` `${_f}`
!macroend
!define isUpdated `"" isUpdated ""`
!macro _isForceRun _a _b _t _f
  ${StdUtils.TestParameter} $R9 "force-run"
  StrCmp "$R9" "true" `${_t}` `${_f}`
!macroend
!define isForceRun `"" isForceRun ""`
!macro _isForAllUsers _a _b _t _f
  ${StdUtils.TestParameter} $R9 "allusers"
  StrCmp "$R9" "true" `${_t}` `${_f}`
!macroend
!define isForAllUsers `"" isForAllUsers ""`
!macro _isForCurrentUser _a _b _t _f
  ${StdUtils.TestParameter} $R9 "currentuser"
  StrCmp "$R9" "true" `${_t}` `${_f}`
!macroend
!define isForCurrentUser `"" isForCurrentUser ""`
!define PRODUCT_NAME "Cinnabar pages"
!define PRODUCT_FILENAME "CinnabarPages"
!define APP_FILENAME "CinnabarPages"
!define VERSION "1.0.0"
!define APP_GUID "CinnabarTest\pages"
!define UNINSTALL_APP_KEY "CinnabarTestPages"
!define allowToChangeInstallationDirectory
!define INSTALL_MODE_PER_ALL_USERS_REQUIRED
!include "${ROOT}\build\installer.nsh"
!include "${TEMPLATES}\common.nsh"
!include "MUI2.nsh"
!include "${TEMPLATES}\multiUser.nsh"
Var launchLink
!include "${TEMPLATES}\assistedInstaller.nsh"
!insertmacro MUI_LANGUAGE "English"
LangString chooseInstallationOptions 1033 "options"
LangString chooseUninstallationOptions 1033 "options"
LangString whoShouldThisApplicationBeInstalledFor 1033 "who"
LangString whoShouldThisApplicationBeRemovedFor 1033 "who"
LangString selectUserMode 1033 "mode"
LangString whichInstallationShouldBeRemoved 1033 "which"
LangString whichInstallationRemove 1033 "which"
LangString freshInstallForAll 1033 "all"
LangString freshInstallForCurrent 1033 "me"
LangString onlyForMe 1033 "me"
LangString forAll 1033 "all"
LangString loginWithAdminAccount 1033 "admin"
LangString perUserInstallExists 1033 "exists"
LangString perUserInstall 1033 "exists"
LangString perMachineInstallExists 1033 "exists"
LangString perMachineInstall 1033 "exists"
LangString reinstallUpgrade 1033 "again"
LangString uninstall 1033 "remove"
OutFile "${OUT}"
RequestExecutionLevel user
Function .onInit
  StrCpy $hasPerUserInstallation "1"
  StrCpy $hasPerMachineInstallation "0"
FunctionEnd
Section
  Sleep 300
  ReadEnvStr $1 CINNABAR_OUT
  FileOpen $0 "$1\installed-$installMode" w
  FileClose $0
  StrCpy $launchLink "$1\app.cmd"
SectionEnd
