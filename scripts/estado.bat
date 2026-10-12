@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0estado_servidor.ps1" %*
pause
