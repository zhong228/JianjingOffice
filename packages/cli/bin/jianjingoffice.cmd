@echo off
rem jianjingoffice launcher for the packaged Windows app: <install>\resources\cli\jianjingoffice.cmd
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\..\JianjingOffice.exe" "%~dp0jianjingoffice.cjs" %*
endlocal
