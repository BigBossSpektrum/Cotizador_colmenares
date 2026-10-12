@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0detener_servidor.ps1" %*
pause
