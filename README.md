# InRepair Tech — Cotizador y órdenes de servicio

Aplicación para un taller de servicio técnico: registra órdenes de recepción de equipos (con fotos y firma del cliente), genera cotizaciones, lleva el historial y muestra un resumen contable. Funciona en la red local del taller desde cualquier navegador y también como app Android.

- **Backend:** Django 5.2 + Django REST Framework, base de datos SQLite.
- **Frontend:** HTML + JavaScript sin framework, Tailwind (CDN) y html2pdf.js para generar los PDF.
- **App Android:** Capacitor 8, que empaqueta la misma carpeta `frontend/`.

## Funciones

- **Nueva orden:** datos del cliente, uno o varios equipos (categoría, marca, modelo, IMEI/serie, contraseña o patrón, estado estético, accesorios, falla reportada), fotos por equipo, firma, presupuesto y abono. Las órdenes se numeran desde 1001.
- **Cotización:** ítems con cantidad y precio unitario, validez, tiempo de entrega y notas. El total se recalcula en el servidor. Se numeran desde 5001. Desde el historial, **Aprobar** abre Nueva Orden con el cliente, el total y los ítems ya llenos; al guardar la orden (con equipo y firma) la cotización queda aprobada y enlazada a ella. Una cotización solo se aprueba una vez; si se borra su orden, vuelve a quedar pendiente.
- **Historial:** búsqueda de órdenes y cotizaciones, cambio de estado (`Recibido` → `En Reparación` → `Listo` → `Entregado`), PDF y envío por WhatsApp.
- **Pagos:** cada orden guarda su historial de pagos (el abono inicial es el primero). Desde el historial se registran abonos parciales o se cancela el saldo completo, indicando el método (efectivo, transferencia/Bre-B, tarjeta u otro). No se permite pagar más que el saldo.
- **Resumen:** facturado y saldo pendiente de las órdenes del periodo, y cobrado según la fecha real de cada pago (hoy, semana, mes o todo), exportación a CSV y respaldo/restauración en JSON.
- **Clientes:** pestaña para registrar, editar, buscar y eliminar clientes (nombre, documento, teléfono, correo, dirección y notas). Cada cliente muestra cuántas órdenes tiene y cuánto debe, y permite crear una orden con sus datos ya llenos o ver sus órdenes. No se permiten documentos ni teléfonos repetidos. El directorio también se actualiza solo con cada orden o cotización (busca por documento y, si no hay, por teléfono) sin borrar el correo, la dirección ni las notas. Eliminar un cliente no borra sus órdenes.

## Estructura

```
main_cotizador/   Configuración de Django (settings, urls)
core/             App principal: modelos, serializers, servicios, vistas y API
frontend/         Interfaz web (index.html, js/config.js, js/api.js, js/app.js)
android/          Proyecto Android generado por Capacitor
scripts/          Scripts para ejecutar el servidor en segundo plano (Windows)
media/            Fotos y firmas subidas (no se versiona)
logs/             Log del servidor (no se versiona)
```

## Puesta en marcha (servidor)

Requisitos: Python 3.11 o superior.

```bash
python -m venv env
env\Scripts\activate          # Windows
# source env/bin/activate     # Linux / macOS

pip install -r requirements.txt
python manage.py migrate
python manage.py createsuperuser   # opcional, para /admin/

python manage.py runserver 0.0.0.0:8000
```

- En el mismo equipo: abre <http://localhost:8000>.
- Desde otros equipos o teléfonos de la red: abre `http://<IP-del-servidor>:8000`. La IP se ve con `ipconfig` (Windows) o `ip a` (Linux).
- Si no conecta, revisa que el firewall de Windows permita el puerto 8000.

Django sirve el frontend y los archivos de `media/`, así que no hace falta otro servidor web.

Para dejarlo funcionando en el taller sin una consola abierta, usa los scripts de la siguiente sección.

## Servidor en segundo plano

La carpeta `scripts/` trae accesos de doble clic que ejecutan el servidor con [Waitress](https://docs.pylonsproject.org/projects/waitress/), sin ventana y escuchando en toda la red local (puerto 8000):

| Script | Qué hace |
|---|---|
| `scripts\iniciar.bat` | Inicia el servidor en segundo plano y muestra las direcciones para conectarse |
| `scripts\detener.bat` | Lo detiene, tanto si se inició a mano como con el inicio automático |
| `scripts\estado.bat` | Indica si está en marcha, si la API responde y muestra las últimas líneas del log |
| `scripts\instalar_inicio_automatico.bat` | Lo programa para que arranque solo al encender el PC, aunque nadie inicie sesión, y abre el puerto 8000 en el firewall (redes privadas) |
| `scripts\desinstalar_inicio_automatico.bat` | Quita el inicio automático y la regla del firewall |

- Los dos scripts de inicio automático piden permisos de administrador (aparece el aviso de Windows).
- El inicio automático crea la tarea **InRepair Servidor** en el Programador de tareas, ejecutada como `SYSTEM`. Si el servidor se cae, Windows lo reinicia hasta 3 veces, una por minuto.
- Si la red del taller figura como "Pública" en Windows, cámbiala a "Privada" para que el firewall deje pasar las conexiones.
- El log se guarda en `logs\servidor.log`. Cuando pasa de 5 MB se renombra a `servidor.log.1`.
- Para otro puerto, ejecuta el `.ps1` directamente, por ejemplo: `powershell -ExecutionPolicy Bypass -File scripts\iniciar_servidor.ps1 -Puerto 9000`.

Con Waitress, el panel `/admin/` funciona pero se ve sin estilos, porque Django solo sirve esos archivos con `runserver`. La app, la API y las fotos no se ven afectadas.

## App Android

Requisitos: Node.js y Android Studio (con el SDK de Android).

```bash
npm install
npx cap sync android     # copia frontend/ al proyecto Android
npx cap open android     # abre Android Studio para compilar o instalar el APK
```

La primera vez que se abre, la app pide la dirección del servidor (por ejemplo `192.168.1.50:8000`). La dirección se guarda en el teléfono y se puede cambiar después desde la configuración. La app usa HTTP sin cifrar hacia la red local; está habilitado en `android/app/src/main/res/xml/network_security_config.xml`.

Cada vez que cambies algo en `frontend/`, ejecuta de nuevo `npx cap sync android` antes de compilar.

## API

Todos los endpoints están bajo `/api/`:

| Método | Ruta | Descripción |
|---|---|---|
| GET, POST | `/api/orders/` | Listar o crear órdenes (POST multipart: `devices` como JSON, fotos en `device_<n>_photos`, `signature`, y `quote_id` opcional para aprobar una cotización) |
| GET, PATCH, DELETE | `/api/orders/<id>/` | Ver, cambiar estado o borrar una orden |
| POST | `/api/orders/<id>/payments/` | Registrar un pago (JSON: `amount`, `method`, `note`). Devuelve la orden actualizada |
| DELETE | `/api/orders/<id>/payments/<pago_id>/` | Eliminar un pago registrado por error |
| GET, POST | `/api/quotes/` | Listar o crear cotizaciones (JSON con `items`) |
| GET, DELETE | `/api/quotes/<id>/` | Ver o borrar una cotización |
| GET, POST | `/api/clients/` | Listar o crear clientes (JSON: `name`, `phone`, `document`, `email`, `address`, `notes`) |
| GET, PATCH, DELETE | `/api/clients/<id>/` | Ver, editar o borrar un cliente (incluye `orders_count` y `pending_balance`) |
| GET | `/api/stats/?range=today\|week\|month\|all` | Resumen contable |
| GET | `/api/export/csv/` | Reporte de órdenes en CSV |
| GET | `/api/backup/export/` | Descargar respaldo JSON |
| POST | `/api/backup/import/` | Restaurar respaldo (campo `file`) |

## Respaldos

- **Restaurar un respaldo reemplaza toda la base de datos.**
- El JSON solo guarda texto y números. Las fotos y firmas no se incluyen: para conservarlas, copia también la carpeta `media/`.
- La forma más completa de respaldar todo es copiar `db.sqlite3` y `media/`.

## Seguridad

El proyecto está pensado para usarse **solo dentro de la red local del taller**:

- La API no tiene autenticación (`AllowAny`) y CORS acepta cualquier origen.
- `DEBUG = True`, `ALLOWED_HOSTS = ['*']` y la `SECRET_KEY` está escrita en `main_cotizador/settings.py`.

No lo expongas a Internet sin antes agregar autenticación, desactivar `DEBUG`, mover la `SECRET_KEY` a una variable de entorno y servirlo con HTTPS.
