# InRepair Tech — Cotizador y órdenes de servicio

Aplicación para un taller de servicio técnico: registra órdenes de recepción de equipos (con fotos y firma del cliente), genera cotizaciones, lleva el historial y muestra un resumen contable. Funciona en la red local del taller desde cualquier navegador y también como app Android.

- **Backend:** Django 5.2 + Django REST Framework, base de datos SQLite.
- **Frontend:** HTML + JavaScript sin framework, Tailwind (CDN) y html2pdf.js para generar los PDF.
- **App Android:** Capacitor 8, que empaqueta la misma carpeta `frontend/`.

## Funciones

- **Nueva orden:** datos del cliente, uno o varios equipos (categoría, marca, modelo, IMEI/serie, contraseña o patrón, estado estético, accesorios, falla reportada), fotos por equipo, firma, presupuesto y abono. Las órdenes se numeran desde 1001.
- **Cotización:** ítems con cantidad y precio unitario, validez, tiempo de entrega y notas. El total se recalcula en el servidor. Se numeran desde 5001. Desde el historial, **Aprobar** abre Nueva Orden con el cliente, el total y los ítems ya llenos; al guardar la orden (con equipo y firma) la cotización queda aprobada y enlazada a ella. Una cotización solo se aprueba una vez; si se borra su orden, vuelve a quedar pendiente.
- **Historial:** búsqueda de órdenes y cotizaciones, filtro y cambio de estado (`Recibido` → `En Diagnóstico` → `Esperando Aprobación` / `Esperando Repuesto` → `En Reparación` → `Listo` → `Entregado`), PDF y envío por WhatsApp.
- **Seguimiento de reparaciones:** cada orden tiene una línea de tiempo con todos sus cambios de estado y las notas de avance del técnico (con nombre opcional). Las notas pueden ser públicas o internas. Cada orden tiene además un código de seguimiento de 8 caracteres: el cliente abre `seguimiento.html?c=<código>` (el enlace va en los mensajes de WhatsApp) y ve el estado, los pasos, el saldo y las novedades públicas, sin documento, teléfono, claves, IMEI ni notas internas. Las órdenes que ya existían reciben código y un primer evento al migrar.
- **Facturas:** solo se factura una orden pagada en su totalidad (el servidor rechaza la factura si queda saldo), y solo si el cliente no debe en ninguna otra de sus órdenes: mientras deba, el botón dice **Cliente con deuda** y el aviso indica qué órdenes y cuánto. Si la orden tiene abonos pero aún debe, el botón cambia a **Actualización de pagos**: un documento sin número (PDF, impresión y WhatsApp) con los pagos recibidos y el saldo pendiente. Sin pagos no se emite ningún documento. En una orden pagada, **Facturar** abre un formulario con ítems editables (se precargan los de la cotización aprobada o el presupuesto de la orden), el IVA de la orden y notas. El servidor numera de forma consecutiva (`FV-0001`, `FV-0002`, ...) y calcula subtotal, IVA y total; la factura guarda su propia copia del cliente (con correo y dirección del directorio). Se ve en PDF y se envía por WhatsApp junto con lo pagado y el saldo de la orden. Una orden tiene una sola factura vigente: para corregirla se **anula** y se emite otra. Las facturas no se borran, y borrar la orden no borra su factura. Es un documento interno: **no reemplaza la factura electrónica de la DIAN**.
- **IVA:** se suma encima del presupuesto. Se agrega con **Sumar IVA (19%)** en Pagos o en el formulario de la factura, y entonces el saldo de la orden sube en el valor del IVA: el cliente lo paga y después se factura con IVA. Una orden sin IVA solo se factura sin IVA, una con IVA solo con IVA, y la factura nunca puede superar lo pagado. El IVA no se cambia si la orden tiene una factura vigente, ni se quita si el cliente ya pagó más que el total sin IVA. Los PDF de la orden, la actualización de pagos, los mensajes de WhatsApp, el balance y el CSV muestran presupuesto, IVA y total con IVA.
- **Pagos:** cada orden guarda su historial de pagos (el abono inicial es el primero). Desde el historial se registran abonos parciales o se cancela el saldo completo, indicando el método (efectivo, transferencia/Bre-B, tarjeta u otro). No se permite pagar más que el saldo.
- **Resumen:** facturado y saldo pendiente de las órdenes del periodo, y cobrado según la fecha real de cada pago (hoy, semana, mes o todo), exportación a CSV y respaldo/restauración en JSON.
- **Clientes:** pestaña para registrar, editar, buscar y eliminar clientes (nombre, documento, teléfono, correo, dirección y notas). Cada cliente muestra cuántas órdenes tiene, cuántas siguen en el taller, la fecha de la última y cuánto debe, y permite crear una orden con sus datos ya llenos. **Historial** abre todas sus órdenes (de la más reciente a la más antigua) con un resumen de cuenta (órdenes, total de servicios, facturas, pagado y saldo), filtros (Todas, En taller, Entregadas, Con saldo) y, en cada orden, el último avance y accesos a Seguimiento, Factura o Actualización de pagos y PDF. No se permiten documentos ni teléfonos repetidos. El directorio también se actualiza solo con cada orden o cotización (busca por documento y, si no hay, por teléfono) sin borrar el correo, la dirección ni las notas. Cada orden queda enlazada a su cliente, así que editar el nombre, documento o teléfono del cliente no le quita órdenes del historial; la orden conserva en su comprobante los datos con que se hizo. Eliminar un cliente no borra sus órdenes: quedan sin cliente y, si se vuelve a registrar con el mismo documento o teléfono, se le asignan de nuevo.

## Estructura

```
main_cotizador/   Configuración de Django (settings, urls)
core/             App principal: modelos, serializers, servicios, vistas y API
frontend/         Interfaz web (index.html, js/config.js, js/api.js, js/app.js) y página pública seguimiento.html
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

python manage.py servidor
```

`python manage.py servidor` arranca Waitress en toda la red local (puerto 8000) y muestra las direcciones para conectarse, por ejemplo:

```
Servidor en marcha en el puerto 8000 (Waitress).
  En este equipo:            http://localhost:8000
  Teléfono, app y otros PC:  http://192.168.0.18:8000
  Otras direcciones (redes virtuales o VPN, normalmente no sirven):
    http://192.168.240.1:8000
```

La dirección de "Teléfono, app y otros PC" es la que se escribe en la app cuando pide el servidor. Es la del servidor, no la de la base de datos: la app nunca abre `db.sqlite3` directamente. En el mismo equipo la app encuentra el servidor sola.

Usa `--puerto 9000` para otro puerto. Si el puerto ya está ocupado, lo avisa en vez de fallar. En Windows también se puede abrir con doble clic en `scripts\servidor_en_ventana.bat`; se detiene con Ctrl+C o cerrando la ventana. Para desarrollar con recarga automática sigue sirviendo `python manage.py runserver 0.0.0.0:8000`.

- En el mismo equipo: abre <http://localhost:8000>.
- En el teléfono o la app: usa la dirección "Teléfono, app y otros PC" que muestra al arrancar, con `http://` y `:8000`. El teléfono debe estar en la misma Wi-Fi.
- Si la IP cambia al reiniciar el router, la app vuelve a pedir la dirección. Para evitarlo, reserva la IP para este equipo en el router ("reserva DHCP").
- Si no aparece ninguna, la IP se ve con `ipconfig` (Windows) o `ip a` (Linux).
- Si no conecta, revisa que el firewall de Windows permita el puerto 8000: `scripts\abrir_firewall.bat` crea la regla.

Django sirve el frontend y los archivos de `media/`, así que no hace falta otro servidor web.

Para dejarlo funcionando en el taller sin una consola abierta, usa los scripts de la siguiente sección.

### Actualizar un equipo que ya está funcionando

Copia el código nuevo encima (sin borrar `db.sqlite3` ni `media/`), instala dependencias si cambiaron (`pip install -r requirements.txt`) y arranca el servidor como siempre. Al arrancar, con `runserver` o con los scripts de Waitress, el sistema revisa la base de datos solo:

1. Si hay cambios pendientes, guarda primero una copia en `respaldos\db-antes-de-actualizar-<fecha>.sqlite3` (se conservan las 10 últimas).
2. Aplica las migraciones pendientes. Agregan las tablas y columnas nuevas y conservan los datos.
3. Revisa que cada tabla y columna del sistema exista, y crea la que falte.

Lo que hizo queda en la consola o en `logs\servidor.log`, en líneas que empiezan por `[base de datos]`. También se puede correr a mano con `python manage.py verificar_bd`. Para desactivar la revisión automática, define la variable de entorno `INREPAIR_AUTO_MIGRATE=0`.

Si algo sale mal, detén el servidor y reemplaza `db.sqlite3` por la copia de `respaldos\`.

## Servidor en segundo plano

La carpeta `scripts/` trae accesos de doble clic que ejecutan el servidor con [Waitress](https://docs.pylonsproject.org/projects/waitress/) escuchando en toda la red local (puerto 8000), en segundo plano o en una ventana:

| Script | Qué hace |
|---|---|
| `scripts\servidor_en_ventana.bat` | Lo ejecuta en una ventana visible con las direcciones para conectarse (Ctrl+C para detenerlo) |
| `scripts\iniciar.bat` | Inicia el servidor en segundo plano y muestra las direcciones para conectarse |
| `scripts\detener.bat` | Lo detiene, tanto si se inició a mano como con el inicio automático |
| `scripts\abrir_firewall.bat` | Abre el puerto 8000 en el firewall (redes privadas) para que conecten el teléfono y otros equipos. No hace falta si se instaló el inicio automático |
| `scripts\estado.bat` | Indica si está en marcha, si la API responde y muestra las últimas líneas del log |
| `scripts\instalar_inicio_automatico.bat` | Lo programa para que arranque solo al encender el PC, aunque nadie inicie sesión, y abre el puerto 8000 en el firewall (redes privadas) |
| `scripts\desinstalar_inicio_automatico.bat` | Quita el inicio automático y la regla del firewall |

- Los dos scripts de inicio automático y `abrir_firewall.bat` piden permisos de administrador (aparece el aviso de Windows).
- `iniciar.bat`, `estado.bat` y `servidor_en_ventana.bat` muestran la dirección para el teléfono destacada y separan las de redes virtuales o VPN. `iniciar.bat` y `estado.bat` además avisan si falta la regla del firewall.
- El inicio automático crea la tarea **InRepair Servidor** en el Programador de tareas, ejecutada como `SYSTEM`. Si el servidor se cae, Windows lo reinicia hasta 3 veces, una por minuto.
- Si la red del taller figura como "Pública" en Windows, cámbiala a "Privada" para que el firewall deje pasar las conexiones.
- El log se guarda en `logs\servidor.log`. Cuando pasa de 5 MB se renombra a `servidor.log.1`.
- Para otro puerto, ejecuta el `.ps1` directamente, por ejemplo: `powershell -ExecutionPolicy Bypass -File scripts\iniciar_servidor.ps1 -Puerto 9000`.

## Panel de administración

En `http://<ip-del-servidor>:8000/admin/` hay un panel (tema Jazzmin) para revisar y corregir órdenes, clientes, pagos, cotizaciones y facturas. Para entrar se necesita un usuario administrador:

```bash
python manage.py createsuperuser
```

- Funciona igual con `runserver` y con Waitress, y sin internet: los estilos e íconos vienen dentro del paquete.
- Las facturas se ven en solo lectura; lo único que se puede hacer con ellas es anularlas (acción *Anular las facturas seleccionadas*).
- El buscador de arriba busca órdenes y clientes; el enlace *Abrir la app* vuelve al cotizador.

## App Android

Requisitos: Node.js y Android Studio (con el SDK de Android).

```bash
npm install
npx cap sync android     # copia frontend/ al proyecto Android
npx cap open android     # abre Android Studio para compilar o instalar el APK
```

Al abrirse, la app busca el servidor sola (la IP guardada y, en el emulador, el computador anfitrión) y solo pide la dirección si no lo encuentra (por ejemplo `192.168.1.50:8000`). La dirección se guarda en el teléfono y se puede cambiar después desde la configuración. La app usa HTTP sin cifrar hacia la red local; está habilitado en `android/app/src/main/res/xml/network_security_config.xml`.

Cada vez que cambies algo en `frontend/`, ejecuta de nuevo `npx cap sync android` antes de compilar.

Plugins: `@capacitor/filesystem` y `@capacitor/share` permiten que **Enviar PDF por WhatsApp** guarde el PDF en la caché de la app y lo adjunte desde el menú de compartir del teléfono, junto con el mensaje completo (orden, pagos, factura o cotización). Un APK compilado antes de agregarlos envía solo el mensaje, sin el PDF.

## API

Todos los endpoints están bajo `/api/`:

| Método | Ruta | Descripción |
|---|---|---|
| GET, POST | `/api/orders/` | Listar o crear órdenes (POST multipart: `devices` como JSON, fotos en `device_<n>_photos`, `signature`, y `quote_id` opcional para aprobar una cotización) |
| GET, PATCH, DELETE | `/api/orders/<id>/` | Ver, cambiar estado (queda en la línea de tiempo) o borrar una orden |
| POST | `/api/orders/<id>/events/` | Seguimiento (JSON: `status` opcional, `note`, `technician`, `is_public`). Con un estado distinto cambia el estado; si no, guarda una nota. Devuelve la orden actualizada |
| DELETE | `/api/orders/<id>/events/<evento_id>/` | Borrar una nota (los cambios de estado no se borran) |
| GET | `/api/track/<código>/` | Consulta pública del estado de una orden por su código de seguimiento |
| GET, POST | `/api/invoices/` | Listar o emitir facturas (JSON: `order_id`, `tax_rate` `0` o `19`, `items`, `notes`) |
| GET | `/api/invoices/<id>/` | Ver una factura |
| POST | `/api/invoices/<id>/annul/` | Anular una factura |
| POST | `/api/orders/<id>/payments/` | Registrar un pago (JSON: `amount`, `method`, `note`). Devuelve la orden actualizada |
| DELETE | `/api/orders/<id>/payments/<pago_id>/` | Eliminar un pago registrado por error |
| GET, POST | `/api/quotes/` | Listar o crear cotizaciones (JSON con `items`) |
| GET, DELETE | `/api/quotes/<id>/` | Ver o borrar una cotización |
| GET, POST | `/api/clients/` | Listar o crear clientes (JSON: `name`, `phone`, `document`, `email`, `address`, `notes`) |
| GET, PATCH, DELETE | `/api/clients/<id>/` | Ver, editar o borrar un cliente (incluye `orders_count`, `orders_in_shop`, `last_order_at` y `pending_balance`) |
| GET | `/api/clients/<id>/orders/` | Historial: las órdenes del cliente, de la más reciente a la más antigua |
| GET | `/api/stats/?range=today\|week\|month\|all` | Resumen contable |
| GET | `/api/export/csv/` | Reporte de órdenes en CSV |
| GET | `/api/backup/export/` | Descargar respaldo JSON |
| POST | `/api/backup/import/` | Restaurar respaldo (campo `file`) |

## Respaldos

- **Restaurar un respaldo reemplaza toda la base de datos.**
- El JSON incluye clientes, órdenes (con pagos, seguimiento y código), cotizaciones y facturas, y solo guarda texto y números. Las fotos y firmas no se incluyen: para conservarlas, copia también la carpeta `media/`.
- La forma más completa de respaldar todo es copiar `db.sqlite3` y `media/`.

## Seguridad

El proyecto está pensado para usarse **solo dentro de la red local del taller**:

- La API no tiene autenticación (`AllowAny`) y CORS acepta cualquier origen.
- `DEBUG = True`, `ALLOWED_HOSTS = ['*']` y la `SECRET_KEY` está escrita en `main_cotizador/settings.py`.
- Por eso el enlace de seguimiento solo abre en teléfonos conectados a la red del taller. Para que los clientes lo consulten desde su casa, primero hay que publicar el servidor de forma segura (ver abajo).

No lo expongas a Internet sin antes agregar autenticación, desactivar `DEBUG`, mover la `SECRET_KEY` a una variable de entorno y servirlo con HTTPS.
