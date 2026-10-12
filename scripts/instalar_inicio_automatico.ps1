# Registra una tarea programada que inicia el servidor al encender el equipo
# (sin necesidad de iniciar sesión) y abre el puerto en el firewall de Windows.
# Requiere administrador.

param([int]$Puerto = 8000)

. "$PSScriptRoot\_comun.ps1"

if (-not (Test-EsAdmin)) {
    Write-Host 'Se necesitan permisos de administrador; acepta el aviso de Windows.' -ForegroundColor Yellow
    Invoke-ComoAdmin $PSCommandPath "-Puerto $Puerto"
    exit 0
}

$scriptInicio = Join-Path $PSScriptRoot 'iniciar_servidor.ps1'
$accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptInicio`" -Puerto $Puerto -PrimerPlano" `
    -WorkingDirectory $Raiz
$disparador = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $NombreTarea -Action $accion -Trigger $disparador -Principal $principal `
    -Settings $config -Description "Servidor de InRepair Tech (Waitress, puerto $Puerto)." -Force | Out-Null
Write-Host "Tarea programada '$NombreTarea' registrada: el servidor arrancará solo al encender el equipo." -ForegroundColor Green

Get-NetFirewallRule -DisplayName $NombreReglaFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $NombreReglaFirewall -Direction Inbound -Protocol TCP -LocalPort $Puerto `
    -Action Allow -Profile Private | Out-Null
Write-Host "Regla de firewall creada: puerto $Puerto abierto en redes privadas." -ForegroundColor Green
Write-Host '  Si la red del taller figura como "Pública" en Windows, cámbiala a "Privada".'

# Si ya hay un servidor iniciado a mano, se cambia por el de la tarea.
if (Get-PidsServidor $Puerto) {
    & "$PSScriptRoot\detener_servidor.ps1" -Puerto $Puerto | Out-Null
}
Start-ScheduledTask -TaskName $NombreTarea

for ($i = 0; $i -lt 15 -and -not (Get-PidsServidor $Puerto); $i++) { Start-Sleep -Seconds 1 }
if (Get-PidsServidor $Puerto) {
    Write-Host 'Servidor iniciado por la tarea programada.' -ForegroundColor Green
    foreach ($ip in Get-IpsLan) { Write-Host "  En la red local:  http://${ip}:$Puerto" }
} else {
    Write-Host "La tarea se registró pero el servidor no arrancó. Revisa $LogServidor" -ForegroundColor Red
}
