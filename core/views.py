import json

from rest_framework import status, viewsets
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from . import services
from .models import Client, Quote, ServiceOrder
from .serializers import (
    ClientSerializer,
    OrderSerializer,
    OrderStatusSerializer,
    QuoteSerializer,
)


class ClientViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Client.objects.all().order_by('name')
    serializer_class = ClientSerializer


class OrderViewSet(viewsets.ModelViewSet):
    queryset = ServiceOrder.objects.all().prefetch_related('devices__photos')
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


class QuoteViewSet(viewsets.ModelViewSet):
    queryset = Quote.objects.all().prefetch_related('items')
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
