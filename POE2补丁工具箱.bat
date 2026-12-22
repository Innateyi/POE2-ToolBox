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
rem 将整段启动与退出码分派包裹在单个括号块内：cmd.exe 会一次性预解析进内存，
rem 即使自更新原地替换了 POE2补丁工具箱.bat 也不会因文件字节偏移变化导致语法错乱。
(
    "%POE_PY%" "%TOOLBOX_DIR%\core\cli.py" %*
    set "EXIT_CODE=!ERRORLEVEL!"
    if "!EXIT_CODE!"=="42" (
        echo.
        echo [工具箱已完成更新，正在自动重新加载新版模块...]
        echo.
        goto RUN_CLI
    )
    if not "!EXIT_CODE!"=="0" (
        echo.
        echo [工具箱异常退出，退出码：!EXIT_CODE!]
        pause
    )
    exit /b !EXIT_CODE!
)
