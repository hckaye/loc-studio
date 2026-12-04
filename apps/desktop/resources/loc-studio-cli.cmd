@echo off
rem loc-studio command line. Runs the bundled CLI with the Node.js runtime inside the app (Electron).
rem Usage: loc-studio-cli.cmd COMMAND [options]    e.g.  loc-studio-cli.cmd status --project C:\work\my-project
setlocal
set "ELECTRON_RUN_AS_NODE=1"
rem Plugins placed next to the app (the "plugins" folder) are loaded as in the desktop app.
if not defined LOC_STUDIO_APP_DIR set "LOC_STUDIO_APP_DIR=%~dp0."
"%~dp0loc-studio.exe" "%~dp0resources\server\apps\cli\dist\index.js" %*
exit /b %ERRORLEVEL%
