"""Puesta al día automática de la base de datos al arrancar el servidor.

Pensado para actualizar un computador que ya funciona: al copiar el código nuevo y
arrancar, la base de datos se pone al día sola, sin tener que correr `migrate` a mano.

1. Si hay migraciones pendientes, primero guarda una copia de la base de datos en
   `respaldos/` (se conservan las últimas MAX_BACKUPS).
2. Aplica las migraciones pendientes (agregan tablas y columnas conservando los datos).
3. Red de seguridad: compara cada tabla con los modelos y crea la tabla o columna que
   todavía falte (por ejemplo, si alguien tocó la base de datos a mano).

Se puede desactivar con la variable de entorno INREPAIR_AUTO_MIGRATE=0.
"""
import io
import os
import sqlite3
from datetime import datetime
from pathlib import Path

from django.apps import apps
from django.conf import settings
from django.core.management import call_command
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

MAX_BACKUPS = 10
BACKUP_DIR_NAME = 'respaldos'


def _log(message):
    # Va a la salida estándar: los scripts de Windows la guardan en logs/servidor.log.
    print(f'[base de datos] {message}', flush=True)


def pending_migrations():
    executor = MigrationExecutor(connection)
    return executor.migration_plan(executor.loader.graph.leaf_nodes())


def backup_sqlite_database(label='antes-de-actualizar'):
    """Copia consistente de la base SQLite (con la API de respaldo de SQLite, segura aunque
    esté abierta). Devuelve la ruta de la copia, o None si no hay nada que copiar."""
    db_settings = settings.DATABASES['default']
    if db_settings['ENGINE'] != 'django.db.backends.sqlite3':
        return None
    db_path = Path(db_settings['NAME'])
    if not db_path.exists() or db_path.stat().st_size == 0:
        return None

    backup_dir = Path(settings.BASE_DIR) / BACKUP_DIR_NAME
    backup_dir.mkdir(exist_ok=True)
    target = backup_dir / f"db-{label}-{datetime.now():%Y%m%d-%H%M%S}.sqlite3"
    source = sqlite3.connect(db_path)
    try:
        destination = sqlite3.connect(target)
        try:
            source.backup(destination)
        finally:
            destination.close()
    finally:
        source.close()

    old = sorted(backup_dir.glob('db-*.sqlite3'))
    for path in old[:-MAX_BACKUPS]:
        path.unlink(missing_ok=True)
    return target


def repair_missing_schema():
    """Crea las tablas y columnas de los modelos que no existan en la base de datos.
    Devuelve la lista de cambios hechos (texto) y la de los que fallaron."""
    done, failed = [], []
    existing_tables = set(connection.introspection.table_names())

    for model in apps.get_models(include_auto_created=True):
        meta = model._meta
        if not meta.managed or meta.proxy or meta.swapped:
            continue
        table = meta.db_table

        if table not in existing_tables:
            try:
                with connection.schema_editor() as editor:
                    editor.create_model(model)
                existing_tables.add(table)
                done.append(f'tabla creada: {table}')
            except Exception as error:  # se registra y se sigue con las demás
                failed.append(f'tabla {table}: {error}')
            continue

        with connection.cursor() as cursor:
            columns = {col.name for col in connection.introspection.get_table_description(cursor, table)}
        for field in meta.local_concrete_fields:
            if field.column in columns:
                continue
            try:
                with connection.schema_editor() as editor:
                    editor.add_field(model, field)
                done.append(f'columna creada: {table}.{field.column}')
            except Exception as error:
                failed.append(f'columna {table}.{field.column}: {error}')
    return done, failed


def ensure_database_schema():
    """Respalda (si hace falta), migra y repara. Nunca lanza excepción: si algo falla lo deja
    en el log con la ruta del respaldo, para que el servidor arranque igual."""
    if os.environ.get('INREPAIR_AUTO_MIGRATE', '1') == '0':
        _log('verificación automática desactivada (INREPAIR_AUTO_MIGRATE=0)')
        return

    backup = None
    try:
        plan = pending_migrations()
        if plan:
            names = ', '.join(f'{migration.app_label}.{migration.name}' for migration, _ in plan)
            backup = backup_sqlite_database()
            if backup:
                _log(f'respaldo guardado en {backup}')
            _log(f'aplicando {len(plan)} migración(es): {names}')
            output = io.StringIO()
            # fake_initial: si las tablas ya existen pero Django no tiene registro de la
            # migración inicial (base creada fuera de las migraciones), no intenta recrearlas.
            call_command('migrate', interactive=False, fake_initial=True, verbosity=1, stdout=output)
            _log('migraciones aplicadas')
        else:
            _log('sin migraciones pendientes')

        done, failed = repair_missing_schema()
        for line in done:
            _log(f'reparado -> {line}')
        for line in failed:
            _log(f'ERROR al reparar -> {line}')
        if not done and not failed:
            _log('estructura verificada: todas las tablas y columnas existen')
    except Exception as error:
        _log(f'ERROR al poner al día la base de datos: {error}')
        if backup:
            _log(f'los datos de antes están en {backup}')
