"""Arranca el servidor con Waitress escuchando en toda la red local y muestra las
direcciones para conectarse desde otros equipos o teléfonos.

    python manage.py servidor              # puerto 8000
    python manage.py servidor --puerto 9000
"""
import socket

from django.core.management.base import BaseCommand, CommandError


def lan_addresses():
    """IPv4 de este equipo (sin 127.x ni 169.254.x). Devuelve (principal, otras): la
    principal es la de la tarjeta con la que sale a la red (Wi-Fi o cable del router),
    la que sirve para el teléfono; las otras suelen ser redes virtuales o VPN."""
    primary = None
    # connect() en UDP no envía nada: solo pregunta qué interfaz usaría.
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(('10.255.255.255', 1))
        primary = probe.getsockname()[0]
    except OSError:
        pass
    finally:
        probe.close()

    found = []
    try:
        found = [info[4][0] for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    except OSError:
        pass

    def usable(ip):
        return bool(ip) and not ip.startswith(('127.', '169.254.', '0.'))

    if not usable(primary):
        primary = None
    others = []
    for ip in found:
        if usable(ip) and ip != primary and ip not in others:
            others.append(ip)
    return primary, others


def port_in_use(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(('0.0.0.0', port))
        except OSError:
            return True
    return False


class Command(BaseCommand):
    help = 'Arranca el servidor (Waitress) en toda la red local y muestra las direcciones para conectarse.'

    def add_arguments(self, parser):
        parser.add_argument('--puerto', type=int, default=8000, help='Puerto TCP (por defecto 8000).')
        parser.add_argument('--hilos', type=int, default=8, help='Hilos de Waitress (por defecto 8).')

    def handle(self, *args, **options):
        try:
            from waitress import serve
        except ImportError as error:
            raise CommandError('Falta Waitress: pip install -r requirements.txt') from error

        port = options['puerto']
        if port_in_use(port):
            raise CommandError(
                f'El puerto {port} ya está en uso: el servidor ya está en marcha o lo usa otro programa. '
                f'Prueba con --puerto {port + 1}.'
            )

        # Al importarlo se revisa y pone al día la base de datos (core/schema.py).
        from main_cotizador.wsgi import application

        primary, others = lan_addresses()
        self.stdout.write(self.style.SUCCESS(f'\nServidor en marcha en el puerto {port} (Waitress).'))
        self.stdout.write(f'  En este equipo:            http://localhost:{port}')
        if primary:
            self.stdout.write(self.style.HTTP_INFO(f'  Teléfono, app y otros PC:  http://{primary}:{port}'))
            if others:
                self.stdout.write('  Otras direcciones (redes virtuales o VPN, normalmente no sirven):')
                for ip in others:
                    self.stdout.write(f'    http://{ip}:{port}')
        elif others:
            for ip in others:
                self.stdout.write(f'  En la red local:           http://{ip}:{port}')
        else:
            self.stdout.write(self.style.WARNING('  No se encontró una red: revisa la conexión Wi-Fi o el cable.'))
        self.stdout.write('  El teléfono debe estar en la misma Wi-Fi. Si no conecta, permite el puerto en el firewall')
        self.stdout.write('  (en Windows: scripts\\abrir_firewall.bat).')
        self.stdout.write('  Ctrl+C para detenerlo.\n')

        try:
            serve(application, listen=f'0.0.0.0:{port}', threads=options['hilos'])
        except KeyboardInterrupt:
            self.stdout.write('\nServidor detenido.')
