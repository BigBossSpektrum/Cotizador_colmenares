@echo off
rem Servidor en esta ventana (Waitress), accesible desde la red local. Ctrl+C para detenerlo.
cd /d "%~dp0.."
if not exist "env\Scripts\python.exe" (
    echo No se encontro el entorno virtual en env\Scripts\python.exe
    echo Crealo primero: python -m venv env  y  env\Scripts\pip install -r requirements.txt
    pause
    exit /b 1
)
"env\Scripts\python.exe" manage.py servidor %*
pause
