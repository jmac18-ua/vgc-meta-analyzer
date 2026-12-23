@echo off
setlocal
cd /d "%~dp0"
title VGC - Captura automatica
echo Para detener la captura, escribe q y pulsa Intro.
call npm.cmd run capture:auto
if errorlevel 1 pause
