from django.core.management.base import BaseCommand

from core.schema import ensure_database_schema


class Command(BaseCommand):
    help = (
        'Pone al día la base de datos: respalda si hay cambios pendientes, aplica las '
        'migraciones y crea las tablas o columnas que falten. El servidor lo hace solo al arrancar.'
    )

    def handle(self, *args, **options):
        ensure_database_schema()
