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

function Get-IpsLan {
    Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.IPAddress -notlike '169.254.*' } |
        Select-Object -ExpandProperty IPAddress
}

function Get-TareaServidor {
    Get-ScheduledTask -TaskName $NombreTarea -ErrorAction SilentlyContinue
}
