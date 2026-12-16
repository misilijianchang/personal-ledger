@echo off
chcp 936 >nul
setlocal EnableExtensions
title 资金台账 · 本地服务
cd /d "%~dp0"

set "NOBROWSER="
if /i "%~1"=="nobrowser" set "NOBROWSER=1"

if not defined PORT set "PORT=3000"
if exist ".env" (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in (".env") do (
    if /i "%%a"=="PORT" if not "%%b"=="" set "PORT=%%b"
  )
)

echo.
echo  ============================================
echo    资金台账 · 本地启动脚本
echo  ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有找到 Node.js，请先安装 Node.js 18 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

rem 服务已经在运行就直接打开浏览器，避免端口冲突
node -e "var h=require('http');var r=h.get({host:'127.0.0.1',port:Number(process.argv[1]),path:'/api/health',timeout:1500},function(s){s.resume();process.exit(s.statusCode===200?0:1)});r.on('error',function(){process.exit(1)});r.on('timeout',function(){r.destroy();process.exit(1)});" "%PORT%" >nul 2>nul
if not errorlevel 1 (
  echo [提示] 资金台账服务已经在运行：http://127.0.0.1:%PORT%/
  if not defined NOBROWSER start "" "http://127.0.0.1:%PORT%/"
  echo.
  exit /b 0
)

if not exist "node_modules\mysql2" (
  echo [1/3] 首次运行，正在安装依赖（npm install），请稍候...
  call npm install
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    echo.
    pause
    exit /b 1
  )
) else (
  echo [1/3] 依赖已就绪
)

if not exist ".env" (
  if exist ".env.example" (
    copy /y ".env.example" ".env" >nul
    echo [提示] 未找到 .env，已按 .env.example 生成默认配置。
  )
)

echo [2/3] 启动本地服务（自动检测 / 启动 MySQL）...
if not defined NOBROWSER (
  echo [3/3] 服务就绪后会自动打开浏览器：http://127.0.0.1:%PORT%/
  start "" /b node "scripts\open-when-ready.js" "http://127.0.0.1:%PORT%/" "http://127.0.0.1:%PORT%/api/health"
) else (
  echo [3/3] 已跳过自动打开浏览器（nobrowser）
)

echo.
echo  提示：保持本窗口开启；按 Ctrl+C 可停止服务。
echo  首次启动需要初始化 MySQL，可能要多等几秒。
echo ----------------------------------------------------------------------------
echo.
node "scripts\dev.js"
set "EXITCODE=%errorlevel%"
echo.
echo ----------------------------------------------------------------------------
if not "%EXITCODE%"=="0" (
  echo [错误] 服务异常退出（退出码 %EXITCODE%），请查看上方日志。
) else (
  echo 服务已停止。
)
echo.
pause
exit /b %EXITCODE%
