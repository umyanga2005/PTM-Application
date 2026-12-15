@echo off
setlocal
set "APP_DIR=%~dp0.."
for %%I in ("%APP_DIR%") do set "APP_DIR=%%~fI"

echo Building Dragon DevDesk for local Windows desktop (port 9999)...
cd /d "%APP_DIR%"
call npm run build
if errorlevel 1 (
  echo Build failed. Make sure Node.js 22+ and npm dependencies are installed.
  pause
  exit /b 1
)

set "RUNNER_VBS=%APP_DIR%\scripts\launch-hidden.vbs"
(
  echo Set WshShell = CreateObject("WScript.Shell"^)
  echo WshShell.CurrentDirectory = "%APP_DIR%"
  echo WshShell.Run "cmd /c node scripts\launch-desktop.mjs", 0, False
) > "%RUNNER_VBS%"

set "DESKTOP_LNK=%USERPROFILE%\Desktop\Dragon DevDesk.lnk"
set "STARTMENU_LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Dragon DevDesk.lnk"
set "ICON_ICO=%APP_DIR%\build\icon.ico"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$s1 = $ws.CreateShortcut('%DESKTOP_LNK%'); " ^
  "$s1.TargetPath = 'wscript.exe'; " ^
  "$s1.Arguments = '\"%RUNNER_VBS%\"'; " ^
  "$s1.WorkingDirectory = '%APP_DIR%'; " ^
  "$s1.IconLocation = '%ICON_ICO%'; " ^
  "$s1.Description = 'Dragon DevDesk (localhost:9999)'; " ^
  "$s1.Save(); " ^
  "$s2 = $ws.CreateShortcut('%STARTMENU_LNK%'); " ^
  "$s2.TargetPath = 'wscript.exe'; " ^
  "$s2.Arguments = '\"%RUNNER_VBS%\"'; " ^
  "$s2.WorkingDirectory = '%APP_DIR%'; " ^
  "$s2.IconLocation = '%ICON_ICO%'; " ^
  "$s2.Description = 'Dragon DevDesk (localhost:9999)'; " ^
  "$s2.Save();"

echo.
echo Installed Dragon DevDesk desktop shortcut at:
echo   %DESKTOP_LNK%
echo Double-click "Dragon DevDesk" on your Desktop to launch on http://localhost:9999.
pause
