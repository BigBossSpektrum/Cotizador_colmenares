# Abre el puerto del servidor en el firewall de Windows (redes privadas), para que el
# teléfono y otros equipos puedan conectarse. Requiere administrador.

param([int]$Puerto = 8000)

. "$PSScriptRoot\_comun.ps1"

if (-not (Test-EsAdmin)) {
    Write-Host 'Se necesitan permisos de administrador; acepta el aviso de Windows.' -ForegroundColor Yellow
    Invoke-ComoAdmin $PSCommandPath "-Puerto $Puerto"
    exit 0
}

Set-ReglaFirewall $Puerto
