; Räumt beim Deinstallieren auf Wunsch wirklich alles weg. Der Haken „Anwendungsdaten löschen“ von
; Tauri entfernt nur zwei Ordner. Schlüssel im Windows-Tresor und Sicherungen kennt nur Klarwert selbst.
; Die Datei beginnt mit einer Byte-Reihenfolge-Marke, sonst liest NSIS die Umlaute falsch.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ${If} $LANGUAGE = 1031
      StrCpy $R8 "Auch deine Sicherungen und Exporte löschen?$\r$\n$\r$\nBehältst du sie, gehen die Sicherungen nur noch mit deinem Wiederherstellungscode auf."
    ${Else}
      StrCpy $R8 "Delete your backups and exports as well?$\r$\n$\r$\nIf you keep them, the backups can only be opened with your recovery code."
    ${EndIf}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 $R8 /SD IDNO IDYES klarwert_delete_all
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --delete-all-data --yes --keep-documents' $R9
    Goto klarwert_deleted
    klarwert_delete_all:
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --delete-all-data --yes' $R9
    klarwert_deleted:
  ${EndIf}
!macroend
