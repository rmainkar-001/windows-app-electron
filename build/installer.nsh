; electron-builder keeps a copy of the installer for its own updater, which this app does not use.
!macro customInstall
  !ifdef APP_INSTALLER_STORE_FILE
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $R9
    RMDir "$R9" ; only succeeds when the folder is empty
  !endif
!macroend

; On a real uninstall, also remove downloaded updates and update logs.
; During an update (isUpdated) that folder holds the recovery copy and must stay.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\${PRODUCT_NAME}-updates"
  ${endIf}
!macroend
