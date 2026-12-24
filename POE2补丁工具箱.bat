@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title POE2 补丁工具箱

set "TOOLBOX_DIR=%~dp0"
if "%TOOLBOX_DIR:~-1%"=="\" set "TOOLBOX_DIR=%TOOLBOX_DIR:~0,-1%"

set "POE_PY=%TOOLBOX_DIR%\runtime\python\poe_python.exe"
set "DOTNET_ROOT=%TOOLBOX_DIR%\runtime\dotnet"
set "DOTNET_MULTILEVEL_LOOKUP=0"
set "DOTNET_CLI_TELEMETRY_OPTOUT=1"
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"
set "PYTHONDONTWRITEBYTECODE=1"

if not exist "%POE_PY%" (
    echo [错误] 找不到内置便携 Python：%POE_PY%
    echo 请确认已完整解压整个补丁工具箱文件夹。
    pause
    exit /b 1
)

:RUN_CLI
(
"%POE_PY%" "%TOOLBOX_DIR%\core\cli.py" %*
set "EXIT_CODE=!ERRORLEVEL!"
if "!EXIT_CODE!"=="42" goto RUN_CLI
if not "!EXIT_CODE!"=="0" (
    echo [补丁工具箱] 操作未完成，退出码 !EXIT_CODE!
    pause
)
exit /b !EXIT_CODE!
)
