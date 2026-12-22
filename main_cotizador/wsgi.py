"""
WSGI config for main_cotizador project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/5.2/howto/deployment/wsgi/
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'main_cotizador.settings')

application = get_wsgi_application()

# Al arrancar (Waitress o runserver), la base de datos se pone al día sola: respaldo,
# migraciones pendientes y columnas o tablas que falten. Ver core/schema.py.
from core.schema import ensure_database_schema  # noqa: E402

ensure_database_schema()
