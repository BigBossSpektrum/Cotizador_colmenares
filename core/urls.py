from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register('orders', views.OrderViewSet, basename='order')
router.register('quotes', views.QuoteViewSet, basename='quote')
router.register('clients', views.ClientViewSet, basename='client')
router.register('invoices', views.InvoiceViewSet, basename='invoice')

urlpatterns = [
    path('', include(router.urls)),
    path('track/<str:code>/', views.TrackView.as_view(), name='track'),
    path('stats/', views.StatsView.as_view(), name='stats'),
    path('export/csv/', views.ExportCSVView.as_view(), name='export-csv'),
    path('backup/export/', views.BackupExportView.as_view(), name='backup-export'),
    path('backup/import/', views.BackupImportView.as_view(), name='backup-import'),
]
