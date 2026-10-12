# Quita el inicio automático: detiene el servidor, borra la tarea programada y
# la regla del firewall. Requiere administrador.

param([int]$Puerto = 8000)

. "$PSScriptRoot\_comun.ps1"

if (-not (Test-EsAdmin)) {
    Write-Host 'Se necesitan permisos de administrador; acepta el aviso de Windows.' -ForegroundColor Yellow
    Invoke-ComoAdmin $PSCommandPath "-Puerto $Puerto"
    exit 0
}

& "$PSScriptRoot\detener_servidor.ps1" -Puerto $Puerto

if (Get-TareaServidor) {
    Unregister-ScheduledTask -TaskName $NombreTarea -Confirm:$false
    Write-Host "Tarea programada '$NombreTarea' eliminada." -ForegroundColor Green
} else {
    Write-Host 'No había tarea programada.'
}

$regla = Get-NetFirewallRule -DisplayName $NombreReglaFirewall -ErrorAction SilentlyContinue
if ($regla) {
    $regla | Remove-NetFirewallRule
    Write-Host 'Regla de firewall eliminada.' -ForegroundColor Green
}
