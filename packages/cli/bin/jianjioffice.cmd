@echo off
rem jianjioffice launcher for the packaged Windows app: <install>\resources\cli\jianjioffice.cmd
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\JianjiOffice.exe" "%~dp0jianjioffice.cjs" %*
endlocal
