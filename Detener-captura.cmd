@echo off
setlocal
cd /d "%~dp0"
title VGC - Detener captura
node scripts\capture-control.cjs stop
if errorlevel 1 pause
