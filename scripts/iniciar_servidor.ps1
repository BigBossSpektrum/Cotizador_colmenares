# Inicia el servidor (Waitress) sin ventana, escuchando en toda la red local.
#
#   -Puerto       Puerto TCP (por defecto 8000).
#   -PrimerPlano  Se queda ejecutando hasta que el servidor se detenga. Lo usa la
#                 tarea programada, para que Windows lo reinicie si se cae.

param(
    [int]$Puerto = 8000,
    [switch]$PrimerPlano
)

. "$PSScriptRoot\_comun.ps1"

if (-not (Test-Path $Python)) {
    Write-Host "No se encontró el entorno virtual en $Python" -ForegroundColor Red
    Write-Host 'Créalo primero: python -m venv env  y  env\Scripts\pip install -r requirements.txt'
    exit 1
}

if (Get-PidsServidor $Puerto) {
    Write-Host "El servidor ya está en marcha en el puerto $Puerto." -ForegroundColor Yellow
    exit 0
}

New-Item -ItemType Directory -Force $DirLogs | Out-Null

# Rotación simple para que el log no crezca sin límite.
if ((Test-Path $LogServidor) -and (Get-Item $LogServidor).Length -gt 5MB) {
    Move-Item -Force $LogServidor "$LogServidor.1"
}

Add-Content -Path $LogServidor -Encoding UTF8 -Value "===== Inicio $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') (puerto $Puerto) ====="

# cmd /c redirige stdout y stderr al mismo log sin que PowerShell los altere.
$comando = "`"`"$Python`" -u -m waitress --listen=0.0.0.0:$Puerto --threads=8 main_cotizador.wsgi:application >> `"$LogServidor`" 2>&1`""

if ($PrimerPlano) {
    Set-Location $Raiz
    Set-Content -Path $ArchivoPid -Value $PID
    & cmd.exe /c $comando
    exit $LASTEXITCODE
}

$proceso = Start-Process -FilePath 'cmd.exe' -ArgumentList "/c $comando" -WorkingDirectory $Raiz -WindowStyle Hidden -PassThru
Set-Content -Path $ArchivoPid -Value $proceso.Id

for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    if (Get-PidsServidor $Puerto) {
        Write-Host "Servidor en marcha en el puerto $Puerto." -ForegroundColor Green
        Write-Host "  En este equipo:   http://localhost:$Puerto"
        foreach ($ip in Get-IpsLan) { Write-Host "  En la red local:  http://${ip}:$Puerto" }
        Write-Host "  Log: $LogServidor"
        exit 0
    }
    if ($proceso.HasExited) { break }
}

Write-Host 'El servidor no arrancó. Últimas líneas del log:' -ForegroundColor Red
Get-Content $LogServidor -Tail 20
exit 1
