@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0abrir_firewall.ps1" %*
pause
