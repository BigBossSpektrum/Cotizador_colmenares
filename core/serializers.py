from decimal import Decimal

from rest_framework import serializers

from .models import (
    Client, Device, DevicePhoto, Invoice, InvoiceItem, OrderEvent, Payment, Quote, QuoteItem, ServiceOrder,
)


class ClientSerializer(serializers.ModelSerializer):
    # Resumen de las órdenes del cliente. El índice de órdenes se arma una sola vez por
    # respuesta (se guarda en el contexto, compartido con todos los items de una lista).
    orders_count = serializers.SerializerMethodField()
    orders_in_shop = serializers.SerializerMethodField()
    last_order_at = serializers.SerializerMethodField()
    pending_balance = serializers.SerializerMethodField()

    class Meta:
        model = Client
        fields = [
            'id', 'name', 'document', 'phone', 'email', 'address', 'notes',
            'orders_count', 'orders_in_shop', 'last_order_at', 'pending_balance', 'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']
        extra_kwargs = {'phone': {'allow_blank': False, 'required': True}}

    def _client_orders(self, client):
        from .services import index_orders_by_client

        if 'orders_by_client' not in self.context:
            self.context['orders_by_client'] = index_orders_by_client()
        return self.context['orders_by_client'].get(client.id, [])

    def get_orders_count(self, client):
        return len(self._client_orders(client))

    def get_orders_in_shop(self, client):
        return sum(1 for o in self._client_orders(client) if o.status != 'Entregado')

    def get_last_order_at(self, client):
        dates = [o.created_at for o in self._client_orders(client)]
        # Mismo formato que el resto de fechas de la API.
        return serializers.DateTimeField().to_representation(max(dates)) if dates else None

    def get_pending_balance(self, client):
        return str(sum((o.balance for o in self._client_orders(client)), Decimal('0')))

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError('El nombre es obligatorio.')
        return value

    def validate_document(self, value):
        value = value.strip() or 'N/A'
        # Las órdenes encuentran al cliente por documento y luego por teléfono: no puede haber repetidos.
        if value != 'N/A' and self._others().filter(document=value).exists():
            raise serializers.ValidationError('Ya existe un cliente con este documento.')
        return value

    def validate_phone(self, value):
        value = value.strip()
        if self._others().filter(phone=value).exists():
            raise serializers.ValidationError('Ya existe un cliente con este teléfono.')
        return value

    def validate(self, attrs):
        if self.instance is None and 'document' not in attrs:
            attrs['document'] = 'N/A'  # mismo valor que guarda upsert_client cuando no hay documento
        return attrs

    def _others(self):
        qs = Client.objects.all()
        return qs.exclude(pk=self.instance.pk) if self.instance else qs


class DevicePhotoSerializer(serializers.ModelSerializer):
    class Meta:
        model = DevicePhoto
        fields = ['id', 'image']


class DeviceSerializer(serializers.ModelSerializer):
    photos = DevicePhotoSerializer(many=True, read_only=True)

    class Meta:
        model = Device
        fields = [
            'id', 'category', 'brand', 'model', 'serial_imei', 'pass_pattern',
            'cosmetic_state', 'accessories', 'reported_issue', 'photos',
        ]


class PaymentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Payment
        fields = ['id', 'amount', 'method', 'note', 'created_at']
        read_only_fields = ['id', 'created_at']

    def validate_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError('El monto del pago debe ser mayor que cero.')
        order = self.context.get('order')
        if order is not None and value > order.balance:
            raise serializers.ValidationError(
                f'El pago supera el saldo pendiente (${order.balance:,.0f}).'.replace(',', '.')
            )
        return value


class OrderEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = OrderEvent
        fields = ['id', 'kind', 'status', 'note', 'technician', 'is_public', 'created_at']
        read_only_fields = ['id', 'kind', 'created_at']


class OrderSerializer(serializers.ModelSerializer):
    devices = DeviceSerializer(many=True, read_only=True)
    payments = PaymentSerializer(many=True, read_only=True)
    events = OrderEventSerializer(many=True, read_only=True)
    display_id = serializers.ReadOnlyField()
    amount_paid = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    balance = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    tax_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    total_due = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    quote_display_id = serializers.SerializerMethodField()
    invoice = serializers.SerializerMethodField()

    class Meta:
        model = ServiceOrder
        fields = [
            'id', 'display_id', 'client_id', 'client_name', 'client_document', 'client_phone',
            'created_at', 'cost_total', 'tax_rate', 'tax_amount', 'total_due', 'amount_paid', 'balance', 'status',
            'signature', 'devices', 'payments', 'quote_display_id',
            'tracking_code', 'events', 'invoice',
        ]
        # El IVA se cambia solo con la acción /tax/, que valida pagos y facturas.
        read_only_fields = ['id', 'client_id', 'created_at', 'tracking_code', 'tax_rate']

    def get_invoice(self, order):
        # Factura vigente (no anulada) de la orden. Se filtra en Python para aprovechar el prefetch.
        active = next((i for i in order.invoices.all() if i.status == 'Emitida'), None)
        return {'id': active.id, 'display_number': active.display_number} if active else None

    def get_quote_display_id(self, order):
        # Relación inversa uno a uno: sin cotización Django lanza RelatedObjectDoesNotExist,
        # que hereda de AttributeError, así que getattr devuelve None.
        quote = getattr(order, 'quote', None)
        return quote.display_id if quote else None


class OrderStatusSerializer(serializers.ModelSerializer):
    class Meta:
        model = ServiceOrder
        fields = ['status']


class QuoteItemSerializer(serializers.ModelSerializer):
    line_total = serializers.ReadOnlyField()

    class Meta:
        model = QuoteItem
        fields = ['id', 'description', 'quantity', 'unit_price', 'line_total']


class QuoteSerializer(serializers.ModelSerializer):
    items = QuoteItemSerializer(many=True, read_only=True)
    display_id = serializers.ReadOnlyField()
    order_display_id = serializers.ReadOnlyField(source='order.display_id', default=None)

    class Meta:
        model = Quote
        fields = [
            'id', 'display_id', 'client_name', 'client_document', 'client_phone',
            'created_at', 'validity_days', 'delivery_time', 'notes', 'total_amount', 'items',
            'order_id', 'order_display_id', 'approved_at',
        ]
        read_only_fields = ['id', 'created_at', 'total_amount', 'order_id', 'approved_at']


class InvoiceItemSerializer(serializers.ModelSerializer):
    line_total = serializers.ReadOnlyField()

    class Meta:
        model = InvoiceItem
        fields = ['id', 'description', 'quantity', 'unit_price', 'line_total']


class InvoiceSerializer(serializers.ModelSerializer):
    items = InvoiceItemSerializer(many=True, read_only=True)
    display_number = serializers.ReadOnlyField()
    order_display_id = serializers.ReadOnlyField(source='order.display_id', default=None)
    # Pagos de la orden al momento de consultar la factura (no al emitirla).
    order_amount_paid = serializers.SerializerMethodField()
    order_balance = serializers.SerializerMethodField()

    class Meta:
        model = Invoice
        fields = [
            'id', 'number', 'display_number', 'order_id', 'order_display_id', 'status',
            'client_name', 'client_document', 'client_phone', 'client_email', 'client_address',
            'tax_rate', 'subtotal', 'tax_amount', 'total', 'notes', 'items',
            'order_amount_paid', 'order_balance', 'created_at', 'annulled_at',
        ]
        read_only_fields = fields

    def get_order_amount_paid(self, invoice):
        return str(invoice.order.amount_paid) if invoice.order else None

    def get_order_balance(self, invoice):
        return str(invoice.order.balance) if invoice.order else None
