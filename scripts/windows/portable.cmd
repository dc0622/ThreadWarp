@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "TW_CHECK="
if /i "%~1"=="--check" set "TW_CHECK=--check"
if /i "%~1"=="--no-open" set "TW_CHECK=--no-open"
if /i "%~1"=="--prompt" set "TW_CHECK=--prompt"
if not "%~1"=="" if not defined TW_CHECK exit /b 2
if not "%~2"=="" if not "%TW_CHECK%"=="--no-open" exit /b 2
if not "%~3"=="" exit /b 2
set "TW_INPUT="
if not "%~2"=="" set TW_INPUT="%~f2"
set "NODE_OPTIONS="
set "NODE_PATH="
set "ELECTRON_RUN_AS_NODE="
set "RECAP_DISABLE_OS_CLIPBOARD=1"
set "TW_NODE=%~dp0runtime\node.exe"
if not exist "%TW_NODE%" goto :missing
if not exist "%~dp0scripts\windows\portable.mjs" goto :missing
pushd "%~dp0" || exit /b 1
"%TW_NODE%" "scripts\windows\portable.mjs" TW_ACTION %TW_CHECK% %TW_INPUT%
set "TW_RESULT=%ERRORLEVEL%"
popd
if not defined TW_CHECK pause
exit /b %TW_RESULT%

:missing
echo ThreadWarp Reader is incomplete. Extract the full ZIP into a new folder.
if not defined TW_CHECK pause
exit /b 1
