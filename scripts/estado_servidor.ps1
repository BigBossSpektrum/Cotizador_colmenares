# Muestra si el servidor está en marcha, si responde y las últimas líneas del log.

param([int]$Puerto = 8000)

. "$PSScriptRoot\_comun.ps1"

$pids = @(Get-PidsServidor $Puerto)
if ($pids.Count -eq 0) {
    Write-Host "Servidor DETENIDO (nada escucha en el puerto $Puerto)." -ForegroundColor Red
} else {
    Write-Host "Servidor EN MARCHA en el puerto $Puerto (PID $($pids -join ', '))." -ForegroundColor Green
    try {
        $respuesta = Invoke-WebRequest -Uri "http://localhost:$Puerto/api/stats/" -UseBasicParsing -TimeoutSec 5
        Write-Host "  La API responde (HTTP $($respuesta.StatusCode))."
    } catch {
        Write-Host "  La API no responde: $($_.Exception.Message)" -ForegroundColor Yellow
    }
    Write-Host "  En este equipo:   http://localhost:$Puerto"
    foreach ($ip in Get-IpsLan) { Write-Host "  En la red local:  http://${ip}:$Puerto" }
}

$tarea = Get-TareaServidor
if ($tarea) {
    Write-Host "Inicio automático: instalado (tarea '$NombreTarea', estado $($tarea.State))."
} else {
    Write-Host 'Inicio automático: no instalado.'
}

if (Test-Path $LogServidor) {
    Write-Host ''
    Write-Host "Últimas líneas de $LogServidor :"
    Get-Content $LogServidor -Tail 10
}
