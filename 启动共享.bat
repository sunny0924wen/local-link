@echo off
chcp 65001 >nul
title Local Link - 命令行共享
cd /d "%~dp0"

if not exist "node_modules" (
  echo 首次运行，正在安装依赖...
  call npm install --no-audit --no-fund
)

echo.
echo 正在启动 Local Link 共享服务...
echo.

node server.js
pause
