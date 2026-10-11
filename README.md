# InRepair Tech — Cotizador y órdenes de servicio

Aplicación para un taller de servicio técnico: registra órdenes de recepción de equipos (con fotos y firma del cliente), genera cotizaciones, lleva el historial y muestra un resumen contable. Funciona en la red local del taller desde cualquier navegador y también como app Android.

- **Backend:** Django 5.2 + Django REST Framework, base de datos SQLite.
- **Frontend:** HTML + JavaScript sin framework, Tailwind (CDN) y html2pdf.js para generar los PDF.
- **App Android:** Capacitor 8, que empaqueta la misma carpeta `frontend/`.

## Funciones

- **Nueva orden:** datos del cliente, uno o varios equipos (categoría, marca, modelo, IMEI/serie, contraseña o patrón, estado estético, accesorios, falla reportada), fotos por equipo, firma, presupuesto y abono. Las órdenes se numeran desde 1001.
- **Cotización:** ítems con cantidad y precio unitario, validez, tiempo de entrega y notas. El total se recalcula en el servidor. Se numeran desde 5001.
- **Historial:** búsqueda de órdenes y cotizaciones, cambio de estado (`Recibido` → `En Reparación` → `Listo` → `Entregado`), PDF y envío por WhatsApp.
- **Resumen:** facturado, cobrado y saldo pendiente (hoy, semana, mes o todo), exportación a CSV y respaldo/restauración en JSON.
- **Directorio de clientes:** se actualiza solo con cada orden o cotización. Busca coincidencias por documento y, si no hay, por teléfono.

## Estructura

```
main_cotizador/   Configuración de Django (settings, urls)
core/             App principal: modelos, serializers, servicios, vistas y API
frontend/         Interfaz web (index.html, js/config.js, js/api.js, js/app.js)
android/          Proyecto Android generado por Capacitor
media/            Fotos y firmas subidas (no se versiona)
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
| GET, POST | `/api/orders/` | Listar o crear órdenes (POST multipart: `devices` como JSON, fotos en `device_<n>_photos`, `signature`) |
| GET, PATCH, DELETE | `/api/orders/<id>/` | Ver, cambiar estado o borrar una orden |
| GET, POST | `/api/quotes/` | Listar o crear cotizaciones (JSON con `items`) |
| GET, DELETE | `/api/quotes/<id>/` | Ver o borrar una cotización |
| GET | `/api/clients/` | Directorio de clientes |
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
