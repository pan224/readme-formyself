; Runs the macros of build/installer.nsh against a key of its own. Built and started by registry.mjs.
Unicode true
!include LogicLib.nsh
!include "${ROOT}\build\installer.nsh"
Name "registry"
OutFile "${OUT}"
RequestExecutionLevel user
SilentInstall silent
Section
  SetShellVarContext current
  ReadEnvStr $LANGUAGE CINNABAR_LANG
  StrCpy $INSTDIR "C:\Apps\Cinnabar"
  ReadEnvStr $9 CINNABAR_MODE
  ${If} $9 == "remove"
    !insertmacro customUnInstall
  ${Else}
    !insertmacro customInstall
  ${EndIf}
SectionEnd
