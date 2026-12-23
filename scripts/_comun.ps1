# Rutas y funciones compartidas por los scripts del servidor.
# Se carga con: . "$PSScriptRoot\_comun.ps1"

$Raiz = Split-Path -Parent $PSScriptRoot
$Python = Join-Path $Raiz 'env\Scripts\python.exe'
$DirLogs = Join-Path $Raiz 'logs'
$LogServidor = Join-Path $DirLogs 'servidor.log'
$ArchivoPid = Join-Path $DirLogs 'servidor.pid'

$NombreTarea = 'InRepair Servidor'
$NombreReglaFirewall = 'InRepair Servidor'

function Test-EsAdmin {
    $identidad = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identidad)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# Vuelve a lanzar el script actual como administrador (aparece el aviso de UAC)
# y deja la ventana abierta para que se pueda leer el resultado.
function Invoke-ComoAdmin([string]$RutaScript, [string]$Argumentos = '') {
    $lista = "-NoProfile -ExecutionPolicy Bypass -NoExit -File `"$RutaScript`" $Argumentos"
    Start-Process -FilePath 'powershell.exe' -ArgumentList $lista -Verb RunAs
}

# PIDs de los procesos que escuchan en el puerto (vacío si el servidor no está en marcha).
function Get-PidsServidor([int]$Puerto) {
    Get-NetTCPConnection -LocalPort $Puerto -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
}

# IPv4 del equipo. Principal = la de una tarjeta conectada con puerta de enlace (Wi-Fi o
# cable del router): esa es la que sirve para el teléfono. Las demás suelen ser redes
# virtuales (WSL, Hyper-V, VirtualBox) o VPN, a las que el teléfono no llega.
function Get-IpsLan {
    $principales = @(Get-NetIPConfiguration -ErrorAction SilentlyContinue |
        Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
        ForEach-Object { $_.IPv4Address.IPAddress })

    Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
        ForEach-Object {
            [pscustomobject]@{
                Ip        = $_.IPAddress
                Interfaz  = $_.InterfaceAlias
                Principal = $principales -contains $_.IPAddress
            }
        } |
        Sort-Object -Property @{ Expression = { $_.Principal }; Descending = $true }, Ip
}

# Regla del firewall que deja entrar conexiones al puerto (redes privadas). Requiere administrador.
function Set-ReglaFirewall([int]$Puerto) {
    Get-NetFirewallRule -DisplayName $NombreReglaFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName $NombreReglaFirewall -Direction Inbound -Protocol TCP -LocalPort $Puerto `
        -Action Allow -Profile Private | Out-Null
    Write-Host "Regla de firewall creada: puerto $Puerto abierto en redes privadas." -ForegroundColor Green
    Write-Host '  Si la red del taller figura como "Pública" en Windows, cámbiala a "Privada".'
}

function Test-ReglaFirewall([int]$Puerto) {
    $regla = Get-NetFirewallRule -DisplayName $NombreReglaFirewall -ErrorAction SilentlyContinue
    if (-not $regla) { return $false }
    $puertos = @($regla | Get-NetFirewallPortFilter | Select-Object -ExpandProperty LocalPort)
    return $puertos -contains "$Puerto"
}

# Direcciones para conectarse, con la que hay que poner en el teléfono o la app destacada.
function Show-Direcciones([int]$Puerto) {
    $ips = @(Get-IpsLan)
    $principales = @($ips | Where-Object { $_.Principal })
    $otras = @($ips | Where-Object { -not $_.Principal })

    Write-Host "  En este equipo:            http://localhost:$Puerto"
    if ($principales.Count -gt 0) {
        foreach ($ip in $principales) {
            Write-Host "  Teléfono, app y otros PC:  http://$($ip.Ip):$Puerto   ($($ip.Interfaz))" -ForegroundColor Cyan
        }
        if ($otras.Count -gt 0) {
            Write-Host '  Otras direcciones (redes virtuales o VPN, normalmente no sirven):' -ForegroundColor DarkGray
            foreach ($ip in $otras) { Write-Host "    http://$($ip.Ip):$Puerto   ($($ip.Interfaz))" -ForegroundColor DarkGray }
        }
    } elseif ($otras.Count -gt 0) {
        foreach ($ip in $otras) { Write-Host "  En la red local:           http://$($ip.Ip):$Puerto   ($($ip.Interfaz))" }
    } else {
        Write-Host '  No se encontró una red: revisa la conexión Wi-Fi o el cable.' -ForegroundColor Yellow
    }

    Write-Host '  El teléfono debe estar en la misma Wi-Fi. Si la IP cambia al reiniciar el router,'
    Write-Host '  resérvala para este equipo en el router ("reserva DHCP").'
    if (-not (Test-ReglaFirewall $Puerto)) {
        Write-Host "  Aviso: el firewall no tiene abierto el puerto $Puerto; si el teléfono no conecta," -ForegroundColor Yellow
        Write-Host '  ejecuta scripts\abrir_firewall.bat.' -ForegroundColor Yellow
    }
}

function Get-TareaServidor {
    Get-ScheduledTask -TaskName $NombreTarea -ErrorAction SilentlyContinue
}
