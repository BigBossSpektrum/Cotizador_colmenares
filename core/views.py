import json

from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import services
from .models import Client, Invoice, OrderEvent, Payment, Quote, ServiceOrder
from .serializers import (
    ClientSerializer,
    InvoiceSerializer,
    OrderEventSerializer,
    OrderSerializer,
    OrderStatusSerializer,
    PaymentSerializer,
    QuoteSerializer,
)


class ClientViewSet(viewsets.ModelViewSet):
    """Directorio de clientes. Borrar un cliente no borra sus órdenes: quedan sin cliente
    y conservan su propia copia de los datos."""
    queryset = Client.objects.all().order_by('name')
    serializer_class = ClientSerializer
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def perform_create(self, serializer):
        services.link_unassigned_orders(serializer.save())

    @action(detail=True, methods=['get'])
    def orders(self, request, pk=None):
        """Historial del cliente: sus órdenes, de la más reciente a la más antigua."""
        client = self.get_object()
        queryset = OrderViewSet.queryset.filter(client=client).order_by('-created_at')
        return Response(OrderSerializer(queryset, many=True, context={'request': request}).data)


class OrderViewSet(viewsets.ModelViewSet):
    queryset = ServiceOrder.objects.all().select_related('quote').prefetch_related(
        'devices__photos', 'payments', 'events', 'invoices',
    )
    serializer_class = OrderSerializer
    parser_classes = [MultiPartParser, JSONParser]
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def create(self, request, *args, **kwargs):
        order = services.create_order_from_request(request.data, request.FILES)
        serializer = self.get_serializer(order)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        """Cambia el estado de la orden y lo deja registrado en la línea de tiempo."""
        instance = self.get_object()
        serializer = OrderStatusSerializer(instance, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        new_status = serializer.validated_data.get('status')
        if new_status and new_status != instance.status:
            services.add_order_event(instance, {'status': new_status})
        return Response(self.get_serializer(self.get_object()).data)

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


    @action(detail=True, methods=['post'])
    def tax(self, request, pk=None):
        """Suma (19) o quita (0) el IVA de la orden. Devuelve la orden actualizada."""
        with transaction.atomic():
            order = ServiceOrder.objects.select_for_update().get(pk=self.get_object().pk)
            services.set_order_tax(order, request.data)
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=True, methods=['post'])
    def events(self, request, pk=None):
        """Agrega una nota de seguimiento o un cambio de estado con nota. Devuelve la orden actualizada."""
        services.add_order_event(self.get_object(), request.data)
        return Response(self.get_serializer(self.get_object()).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['delete'], url_path=r'events/(?P<event_id>\d+)')
    def delete_event(self, request, pk=None, event_id=None):
        """Borra una nota. Los cambios de estado no se borran: son el historial de la reparación."""
        order = self.get_object()
        event = get_object_or_404(OrderEvent, pk=event_id, order=order)
        if event.kind != 'note':
            return Response(
                {'detail': 'Los cambios de estado no se pueden borrar.'}, status=status.HTTP_400_BAD_REQUEST,
            )
        event.delete()
        return Response(self.get_serializer(self.get_object()).data)


class InvoiceViewSet(viewsets.ReadOnlyModelViewSet):
    """Facturas: se emiten desde una orden y no se borran; para corregir una se anula y se emite otra."""
    queryset = Invoice.objects.all().select_related('order').prefetch_related('items', 'order__payments')
    serializer_class = InvoiceSerializer

    def create(self, request, *args, **kwargs):
        invoice = services.create_invoice_from_request(request.data)
        return Response(self.get_serializer(self.get_queryset().get(pk=invoice.pk)).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def annul(self, request, pk=None):
        services.annul_invoice(self.get_object())
        return Response(self.get_serializer(self.get_object()).data)


class TrackView(APIView):
    """Consulta pública del estado de una reparación por su código de seguimiento."""
    def get(self, request, code):
        order = get_object_or_404(
            ServiceOrder.objects.prefetch_related('devices', 'payments', 'events'),
            tracking_code=code.strip().upper(),
        )
        return Response(services.tracking_payload(order))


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
