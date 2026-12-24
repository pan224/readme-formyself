; What the installer tells Windows about the app: "Open with" for text files, "Open with" on folders, and the
; Default Apps page of the Settings. electron-builder includes this file by its name. Its own `fileAssociations`
; is not used: it takes .md away from the program that has it and does not give it back.
; tests/installer/registry.mjs runs these macros against a key of its own by defining CINNABAR_ROOT.

!ifndef CINNABAR_ROOT
  !define CINNABAR_ROOT "Software"
!endif
!define CINNABAR_CLASSES "${CINNABAR_ROOT}\Classes"

!macro cinnabarType EXT KIND
  WriteRegNone SHCTX "${CINNABAR_CLASSES}\.${EXT}\OpenWithProgids" "Cinnabar.${KIND}"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Applications\Cinnabar.exe\SupportedTypes" ".${EXT}" ""
  WriteRegStr SHCTX "${CINNABAR_ROOT}\Cinnabar\Capabilities\FileAssociations" ".${EXT}" "Cinnabar.${KIND}"
!macroend

; Becomes the program for a type that has none.
!macro cinnabarDefault EXT
  ReadRegStr $0 HKCU "${CINNABAR_CLASSES}\.${EXT}" ""
  ReadRegStr $1 HKLM "${CINNABAR_CLASSES}\.${EXT}" ""
  ${If} "$0$1" == ""
    WriteRegStr SHCTX "${CINNABAR_CLASSES}\.${EXT}" "" "Cinnabar.Markdown"
  ${EndIf}
!macroend

!macro cinnabarKind KIND LABEL
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Cinnabar.${KIND}" "" "${LABEL}"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Cinnabar.${KIND}\DefaultIcon" "" "$INSTDIR\resources\document.ico"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Cinnabar.${KIND}\shell\open" "FriendlyAppName" "Cinnabar"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Cinnabar.${KIND}\shell\open\command" "" '"$INSTDIR\Cinnabar.exe" "%1"'
!macroend

!macro cinnabarFolder KEY
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\${KEY}\shell\Cinnabar" "" "$2"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\${KEY}\shell\Cinnabar" "Icon" "$INSTDIR\Cinnabar.exe"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\${KEY}\shell\Cinnabar\command" "" '"$INSTDIR\Cinnabar.exe" "%V"'
!macroend

!macro cinnabarForget EXT KIND
  DeleteRegValue SHCTX "${CINNABAR_CLASSES}\.${EXT}\OpenWithProgids" "Cinnabar.${KIND}"
  ReadRegStr $0 SHCTX "${CINNABAR_CLASSES}\.${EXT}" ""
  ${If} $0 == "Cinnabar.${KIND}"
    DeleteRegValue SHCTX "${CINNABAR_CLASSES}\.${EXT}" ""
  ${EndIf}
!macroend

!macro cinnabarRefresh
  ; SHCNE_ASSOCCHANGED: the Explorer reads the above again.
  System::Call "shell32::SHChangeNotify(i,i,i,i) (0x08000000, 0x1000, 0, 0)"
!macroend

; An update goes where the app is, for whom it was installed: there is nothing to choose, so only the progress is shown.
!ifndef BUILD_UNINSTALLER
  !macro customInstallMode
    ${If} ${isUpdated}
      ${If} $hasPerMachineInstallation == "1"
      ${AndIf} $hasPerUserInstallation == "0"
        StrCpy $isForceMachineInstall "1"
      ${Else}
        StrCpy $isForceCurrentInstall "1"
      ${EndIf}
    ${EndIf}
  !macroend

  ; Nor to confirm: the app comes back by itself if the user chose to install now.
  !macro customFinishPage
    Function StartApp
      StrCpy $1 ""
      ${If} ${isUpdated}
        StrCpy $1 "--updated"
      ${EndIf}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    FunctionEnd
    Function cinnabarFinish
      ${If} ${isUpdated}
        ${If} ${isForceRun}
          Call StartApp
        ${EndIf}
        Abort
      ${EndIf}
    FunctionEnd
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
    !define MUI_PAGE_CUSTOMFUNCTION_PRE cinnabarFinish
    !insertmacro MUI_PAGE_FINISH
  !macroend
!endif

!macro customInstall
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  ${If} $LANGUAGE == 2052
  ${OrIf} $LANGUAGE == 1028
    StrCpy $2 "通过 Cinnabar 打开"
    StrCpy $3 "Markdown 文档"
    StrCpy $4 "文本文档"
  ${Else}
    StrCpy $2 "Open with Cinnabar"
    StrCpy $3 "Markdown Document"
    StrCpy $4 "Text Document"
  ${EndIf}

  !insertmacro cinnabarKind Markdown "$3"
  !insertmacro cinnabarKind Text "$4"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Applications\Cinnabar.exe" "FriendlyAppName" "Cinnabar"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Applications\Cinnabar.exe\DefaultIcon" "" "$INSTDIR\resources\document.ico"
  WriteRegStr SHCTX "${CINNABAR_CLASSES}\Applications\Cinnabar.exe\shell\open\command" "" '"$INSTDIR\Cinnabar.exe" "%1"'
  WriteRegStr SHCTX "${CINNABAR_ROOT}\Cinnabar\Capabilities" "ApplicationName" "Cinnabar"
  WriteRegStr SHCTX "${CINNABAR_ROOT}\Cinnabar\Capabilities" "ApplicationDescription" "Markdown editor"
  WriteRegStr SHCTX "${CINNABAR_ROOT}\Cinnabar\Capabilities" "ApplicationIcon" "$INSTDIR\Cinnabar.exe,0"
  WriteRegStr SHCTX "${CINNABAR_ROOT}\RegisteredApplications" "Cinnabar" "${CINNABAR_ROOT}\Cinnabar\Capabilities"

  !insertmacro cinnabarType md Markdown
  !insertmacro cinnabarType markdown Markdown
  !insertmacro cinnabarType mdown Markdown
  !insertmacro cinnabarType mkd Markdown
  !insertmacro cinnabarType mdx Markdown
  !insertmacro cinnabarType rmd Markdown
  !insertmacro cinnabarType qmd Markdown
  !insertmacro cinnabarType txt Text
  !insertmacro cinnabarDefault md
  !insertmacro cinnabarDefault markdown

  !insertmacro cinnabarFolder "Directory"
  !insertmacro cinnabarFolder "Directory\Background"
  !insertmacro cinnabarRefresh
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro customUnInstall
  Push $0
  !insertmacro cinnabarForget md Markdown
  !insertmacro cinnabarForget markdown Markdown
  !insertmacro cinnabarForget mdown Markdown
  !insertmacro cinnabarForget mkd Markdown
  !insertmacro cinnabarForget mdx Markdown
  !insertmacro cinnabarForget rmd Markdown
  !insertmacro cinnabarForget qmd Markdown
  !insertmacro cinnabarForget txt Text
  DeleteRegKey SHCTX "${CINNABAR_CLASSES}\Cinnabar.Markdown"
  DeleteRegKey SHCTX "${CINNABAR_CLASSES}\Cinnabar.Text"
  DeleteRegKey SHCTX "${CINNABAR_CLASSES}\Applications\Cinnabar.exe"
  DeleteRegKey SHCTX "${CINNABAR_CLASSES}\Directory\shell\Cinnabar"
  DeleteRegKey SHCTX "${CINNABAR_CLASSES}\Directory\Background\shell\Cinnabar"
  DeleteRegValue SHCTX "${CINNABAR_ROOT}\RegisteredApplications" "Cinnabar"
  DeleteRegKey SHCTX "${CINNABAR_ROOT}\Cinnabar"
  !insertmacro cinnabarRefresh
  Pop $0
!macroend
