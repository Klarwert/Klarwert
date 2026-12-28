; Räumt beim Deinstallieren auf Wunsch wirklich alles weg. Der Haken „Anwendungsdaten löschen“ von
; Tauri entfernt nur zwei Ordner. Schlüssel im Windows-Tresor und Sicherungen kennt nur Thesarium selbst.
; Die Datei beginnt mit einer Byte-Reihenfolge-Marke, sonst liest NSIS die Umlaute falsch.

; Bis 0.2.4 hieß die App Klarwert. Windows hielte Thesarium sonst für ein zweites Programm, und beide benutzten dieselben
; Daten. Entfernt wird nur das alte Programm, die Daten bleiben.
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R7 HKCU "${WINDOWSUNINSTKEY}\Klarwert" "UninstallString"
  ${If} $R7 != ""
    StrCpy $R6 $R7 -1 1 ; ohne Anführungszeichen
    ${GetParent} $R6 $R6
    ; Mit „_?=“ wartet ExecWait wirklich. Dafür löscht sich das Deinstallationsprogramm nicht selbst.
    ExecWait '$R7 /S _?=$R6'
    ; Windows hält ein eben beendetes Programm manchmal noch kurz fest, vor allem auf Geräten mit ARM. Darum bis zu 20 Sekunden lang.
    ${For} $R5 1 40
      Delete "$R6\klarwert.exe"
      Delete "$R6\uninstall.exe"
      RMDir "$R6"
      ${IfNot} ${FileExists} "$R6\*.*"
        ${Break}
      ${EndIf}
      Sleep 500
    ${Next}
  ${EndIf}
  ; 0.1.x gab es auch als .msi. Windows legt sie unter einer Kennung in geschweiften Klammern ab.
  StrCpy $R8 0
  klarwert_msi_next:
    EnumRegKey $R7 HKLM "${WINDOWSUNINSTKEY}" $R8
    StrCmp $R7 "" klarwert_msi_done
    IntOp $R8 $R8 + 1
    ReadRegStr $R6 HKLM "${WINDOWSUNINSTKEY}\$R7" "DisplayName"
    StrCmp $R6 "Klarwert" 0 klarwert_msi_next
    StrCpy $R6 $R7 1
    StrCmp $R6 "{" 0 klarwert_msi_next
    ExecWait 'msiexec.exe /x $R7 /passive /norestart'
  klarwert_msi_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ${If} $LANGUAGE = 1031
      StrCpy $R8 "Auch deine Sicherungen und Exporte löschen?$\r$\n$\r$\nBehältst du sie, gehen die Sicherungen nur noch mit deinem Wiederherstellungscode auf."
    ${Else}
      StrCpy $R8 "Delete your backups and exports as well?$\r$\n$\r$\nIf you keep them, the backups can only be opened with your recovery code."
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 $R8 /SD IDNO IDYES thesarium_delete_all
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --delete-all-data --yes --keep-documents' $R9
    Goto thesarium_deleted
    thesarium_delete_all:
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --delete-all-data --yes' $R9
    thesarium_deleted:
  ${EndIf}
!macroend
