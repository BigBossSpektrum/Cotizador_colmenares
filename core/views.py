import json

from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import services
from .models import Client, Payment, Quote, ServiceOrder
from .serializers import (
    ClientSerializer,
    OrderSerializer,
    OrderStatusSerializer,
    PaymentSerializer,
    QuoteSerializer,
)


class ClientViewSet(viewsets.ModelViewSet):
    """Directorio de clientes. Borrar un cliente no toca sus órdenes: cada orden
    conserva su propia copia de los datos del cliente."""
    queryset = Client.objects.all().order_by('name')
    serializer_class = ClientSerializer
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']


class OrderViewSet(viewsets.ModelViewSet):
    queryset = ServiceOrder.objects.all().select_related('quote').prefetch_related('devices__photos', 'payments')
    serializer_class = OrderSerializer
    parser_classes = [MultiPartParser, JSONParser]
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def create(self, request, *args, **kwargs):
        order = services.create_order_from_request(request.data, request.FILES)
        serializer = self.get_serializer(order)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        instance = self.get_object()
        serializer = OrderStatusSerializer(instance, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(self.get_serializer(instance).data)

    def perform_destroy(self, instance):
        # La cotización de origen (si la hay) vuelve a quedar pendiente de aprobación.
        Quote.objects.filter(order=instance).update(approved_at=None)
        instance.delete()

    @action(detail=True, methods=['post'])
    def payments(self, request, pk=None):
        """Registra un pago sobre el saldo pendiente. Devuelve la orden actualizada."""
        with transaction.atomic():
            # Bloquea la orden para que dos pagos simultáneos no puedan sobrepasar el saldo.
            order = ServiceOrder.objects.select_for_update().get(pk=self.get_object().pk)
            serializer = PaymentSerializer(data=request.data, context={'order': order})
            serializer.is_valid(raise_exception=True)
            serializer.save(order=order)
        return Response(self.get_serializer(self.get_object()).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['delete'], url_path=r'payments/(?P<payment_id>\d+)')
    def delete_payment(self, request, pk=None, payment_id=None):
        """Elimina un pago registrado por error. Devuelve la orden actualizada."""
        order = self.get_object()
        get_object_or_404(Payment, pk=payment_id, order=order).delete()
        return Response(self.get_serializer(self.get_object()).data)


class QuoteViewSet(viewsets.ModelViewSet):
    queryset = Quote.objects.all().select_related('order').prefetch_related('items')
    serializer_class = QuoteSerializer
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def create(self, request, *args, **kwargs):
        quote = services.create_quote_from_request(request.data)
        serializer = self.get_serializer(quote)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


class StatsView(APIView):
    def get(self, request):
        date_range = request.query_params.get('range', 'all')
        return Response(services.compute_stats(date_range))


class ExportCSVView(APIView):
    def get(self, request):
        return services.export_orders_csv()


class BackupExportView(APIView):
    def get(self, request):
        return services.export_backup_json()


class BackupImportView(APIView):
    parser_classes = [MultiPartParser, JSONParser]

    def post(self, request):
        upload = request.FILES.get('file')
        if upload is None:
            return Response({'detail': 'Falta el archivo de respaldo.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            payload = json.loads(upload.read().decode('utf-8'))
        except (ValueError, UnicodeDecodeError):
            return Response({'detail': 'El archivo no es un JSON de respaldo válido.'}, status=status.HTTP_400_BAD_REQUEST)

        services.restore_backup_json(payload)
        return Response({'detail': 'Base de datos restaurada con éxito.'})
