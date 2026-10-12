# Detiene el servidor, tanto si se inició a mano como si lo lanzó la tarea programada.

param([int]$Puerto = 8000)

. "$PSScriptRoot\_comun.ps1"

function Exit-SiFaltaPermiso {
    if (-not (Test-EsAdmin)) {
        Write-Host 'El servidor lo inició la tarea programada; se necesitan permisos de administrador.' -ForegroundColor Yellow
        Invoke-ComoAdmin $PSCommandPath "-Puerto $Puerto"
        exit 0
    }
}

# Si la tarea está corriendo hay que detenerla a ella: si solo se mata el
# proceso, Windows lo vuelve a iniciar al minuto.
$tarea = Get-TareaServidor
if ($tarea -and $tarea.State -eq 'Running') {
    try {
        Stop-ScheduledTask -TaskName $NombreTarea -ErrorAction Stop
    } catch {
        Exit-SiFaltaPermiso
        throw
    }
}

$pids = @(Get-PidsServidor $Puerto)
if (Test-Path $ArchivoPid) {
    $pidGuardado = [int](Get-Content $ArchivoPid -TotalCount 1)
    # Solo se usa si sigue siendo nuestro proceso (Windows reutiliza los PID).
    $proceso = Get-Process -Id $pidGuardado -ErrorAction SilentlyContinue
    if ($proceso -and $proceso.ProcessName -in @('cmd', 'powershell', 'python')) { $pids += $pidGuardado }
}

foreach ($id in ($pids | Select-Object -Unique)) {
    & taskkill.exe /PID $id /T /F *> $null
}

for ($i = 0; $i -lt 10 -and (Get-PidsServidor $Puerto); $i++) { Start-Sleep -Milliseconds 500 }

if (Get-PidsServidor $Puerto) {
    Exit-SiFaltaPermiso
    Write-Host "No se pudo detener el proceso que usa el puerto $Puerto." -ForegroundColor Red
    exit 1
}

Remove-Item $ArchivoPid -ErrorAction SilentlyContinue
if ($pids.Count -eq 0) {
    Write-Host 'El servidor no estaba en marcha.'
} else {
    Write-Host 'Servidor detenido.' -ForegroundColor Green
}
