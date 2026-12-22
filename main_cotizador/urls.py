"""
URL configuration for main_cotizador project.
"""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from django.views.static import serve

FRONTEND_DIR = settings.BASE_DIR / 'frontend'


def serve_frontend(request, path, document_root):
    """Sirve el frontend pidiendo al navegador que revise si cambió antes de usar su copia
    (no-cache). Sin esto, tras actualizar la app el navegador seguía un rato con el JS viejo.
    Si el archivo no cambió, la respuesta es un 304 vacío, así que casi no cuesta."""
    response = serve(request, path, document_root=document_root)
    response['Cache-Control'] = 'no-cache'
    return response

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/', include('core.urls')),
    path('media/<path:path>', serve, {'document_root': settings.MEDIA_ROOT}),

    # Sirve el frontend estático (frontend/) a cualquier navegador de la LAN.
    # El mismo directorio es el webDir del proyecto Capacitor para el APK.
    path('', serve_frontend, {'document_root': FRONTEND_DIR, 'path': 'index.html'}),
    path('<path:path>', serve_frontend, {'document_root': FRONTEND_DIR}),
]
