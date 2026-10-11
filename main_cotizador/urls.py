"""
URL configuration for main_cotizador project.
"""
from django.conf import settings
from django.contrib import admin
from django.urls import include, path
from django.views.static import serve

FRONTEND_DIR = settings.BASE_DIR / 'frontend'

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/', include('core.urls')),
    path('media/<path:path>', serve, {'document_root': settings.MEDIA_ROOT}),

    # Sirve el frontend estático (frontend/) a cualquier navegador de la LAN.
    # El mismo directorio es el webDir del proyecto Capacitor para el APK.
    path('', serve, {'document_root': FRONTEND_DIR, 'path': 'index.html'}),
    path('<path:path>', serve, {'document_root': FRONTEND_DIR}),
]
