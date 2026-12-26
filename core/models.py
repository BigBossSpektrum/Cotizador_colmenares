import secrets
from decimal import ROUND_HALF_UP, Decimal

from django.db import models
from django.utils import timezone

ORDER_STATUS_CHOICES = [
    ('Recibido', 'Recibido'),
    ('En Diagnóstico', 'En Diagnóstico'),
    ('Esperando Aprobación', 'Esperando Aprobación'),
    ('Esperando Repuesto', 'Esperando Repuesto'),
    ('En Reparación', 'En Reparación'),
    ('Listo', 'Listo'),
    ('Entregado', 'Entregado'),
]

EVENT_KIND_CHOICES = [
    ('status', 'Cambio de estado'),
    ('note', 'Nota'),
]

INVOICE_STATUS_CHOICES = [
    ('Emitida', 'Emitida'),
    ('Anulada', 'Anulada'),
]

# IVA permitido en facturas: sin IVA o IVA general de Colombia.
INVOICE_TAX_RATES = (Decimal('0'), Decimal('19'))

# Sin caracteres que se confunden al dictarlos o leerlos (0/O, 1/I/L).
TRACKING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
TRACKING_CODE_LENGTH = 8


def generate_tracking_code():
    return ''.join(secrets.choice(TRACKING_ALPHABET) for _ in range(TRACKING_CODE_LENGTH))

PAYMENT_METHOD_CHOICES = [
    ('Efectivo', 'Efectivo'),
    ('Transferencia / Bre-B', 'Transferencia / Bre-B'),
    ('Tarjeta', 'Tarjeta'),
    ('Otro', 'Otro'),
]


class Client(models.Model):
    """Directorio de clientes: se edita desde la pestaña Clientes y además el backend
    lo actualiza (upsert) en cada orden/cotización."""
    name = models.CharField(max_length=200)
    document = models.CharField(max_length=50, blank=True, default='')
    phone = models.CharField(max_length=30, blank=True, default='')
    email = models.EmailField(max_length=254, blank=True, default='')
    address = models.CharField(max_length=255, blank=True, default='')
    notes = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'cliente'
        verbose_name_plural = 'clientes'

    def __str__(self):
        return self.name


class ServiceOrder(models.Model):
    # Cliente del directorio al que pertenece la orden. Es lo que une el historial:
    # editar el nombre, documento o teléfono del cliente no lo rompe. Si el cliente
    # se borra, la orden queda sin cliente pero conserva su copia de los datos.
    client = models.ForeignKey(
        Client, related_name='orders', on_delete=models.SET_NULL, null=True, blank=True,
    )
    # Copia del cliente al momento de la orden: lo que sale en el comprobante, aunque
    # el cliente cambie después.
    client_name = models.CharField(max_length=200)
    client_document = models.CharField(max_length=50, blank=True, default='N/A')
    client_phone = models.CharField(max_length=30)

    created_at = models.DateTimeField(auto_now_add=True)

    cost_total = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    # IVA que se suma encima del presupuesto (0 o 19). Con IVA, el cliente debe pagar
    # cost_total + IVA antes de facturar.
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)

    status = models.CharField(max_length=30, choices=ORDER_STATUS_CHOICES, default='Recibido')
    signature = models.ImageField(upload_to='signatures/%Y/%m/', blank=True, null=True)

    # Código que el cliente usa para consultar el estado de su equipo sin entrar al sistema.
    tracking_code = models.CharField(max_length=12, unique=True, null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'orden de servicio'
        verbose_name_plural = 'órdenes de servicio'

    def save(self, *args, **kwargs):
        if not self.tracking_code:
            self.tracking_code = generate_tracking_code()
            while ServiceOrder.objects.filter(tracking_code=self.tracking_code).exists():
                self.tracking_code = generate_tracking_code()
        super().save(*args, **kwargs)

    @property
    def display_id(self):
        # Replica la numeración "bonita" (1001, 1002, ...) del prototipo original.
        return self.id + 1000

    @property
    def amount_paid(self):
        # Se suma en Python (no con aggregate) para aprovechar el prefetch de `payments`.
        return sum((p.amount for p in self.payments.all()), Decimal('0'))

    @property
    def tax_amount(self):
        return (self.cost_total * self.tax_rate / 100).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

    @property
    def total_due(self):
        # Lo que debe pagar el cliente: presupuesto más IVA.
        return self.cost_total + self.tax_amount

    @property
    def balance(self):
        return self.total_due - self.amount_paid

    def __str__(self):
        return f"Orden #{self.display_id} - {self.client_name}"


class Payment(models.Model):
    """Cada pago recibido por una orden: el abono inicial y los pagos posteriores hasta saldarla."""
    order = models.ForeignKey(ServiceOrder, related_name='payments', on_delete=models.CASCADE)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    method = models.CharField(max_length=30, choices=PAYMENT_METHOD_CHOICES, default='Efectivo')
    note = models.CharField(max_length=255, blank=True, default='')
    # default (no auto_now_add) para poder conservar la fecha original al migrar o restaurar respaldos.
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['created_at', 'id']
        verbose_name = 'pago'
        verbose_name_plural = 'pagos'

    def __str__(self):
        return f"Pago ${self.amount} - Orden #{self.order.display_id}"


class OrderEvent(models.Model):
    """Línea de tiempo de la reparación: cada cambio de estado y cada nota del técnico.

    Los eventos públicos los ve el cliente en la página de seguimiento; los internos no.
    """
    order = models.ForeignKey(ServiceOrder, related_name='events', on_delete=models.CASCADE)
    kind = models.CharField(max_length=10, choices=EVENT_KIND_CHOICES, default='note')
    # Estado de la orden después del evento (en las notas, el estado que tenía en ese momento).
    status = models.CharField(max_length=30, choices=ORDER_STATUS_CHOICES, blank=True, default='')
    note = models.TextField(blank=True, default='')
    technician = models.CharField(max_length=100, blank=True, default='')
    is_public = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['created_at', 'id']
        verbose_name = 'evento de orden'
        verbose_name_plural = 'historial de órdenes'

    def __str__(self):
        return f"{self.get_kind_display()} - Orden #{self.order.display_id}"


class Device(models.Model):
    order = models.ForeignKey(ServiceOrder, related_name='devices', on_delete=models.CASCADE)
    category = models.CharField(max_length=100)
    brand = models.CharField(max_length=100)
    model = models.CharField(max_length=150)
    serial_imei = models.CharField(max_length=150, blank=True, default='')
    pass_pattern = models.CharField(max_length=150, blank=True, default='')
    cosmetic_state = models.CharField(max_length=255, blank=True, default='')
    accessories = models.CharField(max_length=500, blank=True, default='Ninguno (Solo equipo)')
    reported_issue = models.TextField()

    class Meta:
        verbose_name = 'equipo'
        verbose_name_plural = 'equipos'

    def __str__(self):
        return f"{self.brand} {self.model}"


class DevicePhoto(models.Model):
    device = models.ForeignKey(Device, related_name='photos', on_delete=models.CASCADE)
    image = models.ImageField(upload_to='device_photos/%Y/%m/')
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'foto de equipo'
        verbose_name_plural = 'fotos de equipos'


class Quote(models.Model):
    client_name = models.CharField(max_length=200)
    client_document = models.CharField(max_length=50, blank=True, default='N/A')
    client_phone = models.CharField(max_length=30)

    created_at = models.DateTimeField(auto_now_add=True)

    validity_days = models.PositiveIntegerField(default=8)
    delivery_time = models.CharField(max_length=150, blank=True, default='')
    notes = models.TextField(blank=True, default='')

    # Recalculado en el servidor a partir de los items; nunca se confía en el valor enviado por el cliente.
    total_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    # Una cotización está aprobada cuando se registró una orden a partir de ella.
    # Si esa orden se borra, la cotización vuelve a quedar pendiente.
    order = models.OneToOneField(
        ServiceOrder, related_name='quote', on_delete=models.SET_NULL, null=True, blank=True,
    )
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'cotización'
        verbose_name_plural = 'cotizaciones'

    @property
    def display_id(self):
        return self.id + 5000

    def __str__(self):
        return f"Cotización #{self.display_id} - {self.client_name}"


class QuoteItem(models.Model):
    quote = models.ForeignKey(Quote, related_name='items', on_delete=models.CASCADE)
    description = models.CharField(max_length=255)
    quantity = models.PositiveIntegerField(default=1)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        verbose_name = 'ítem de cotización'
        verbose_name_plural = 'ítems de cotización'

    @property
    def line_total(self):
        return self.quantity * self.unit_price


class Invoice(models.Model):
    """Factura emitida a partir de una orden. Guarda su propia copia del cliente y de los
    ítems: si la orden cambia o se borra, la factura queda igual. No es factura electrónica DIAN."""
    number = models.PositiveIntegerField(unique=True)
    # SET_NULL: borrar la orden no borra la factura, que es un registro contable.
    order = models.ForeignKey(
        ServiceOrder, related_name='invoices', on_delete=models.SET_NULL, null=True, blank=True,
    )
    status = models.CharField(max_length=10, choices=INVOICE_STATUS_CHOICES, default='Emitida')

    client_name = models.CharField(max_length=200)
    client_document = models.CharField(max_length=50, blank=True, default='N/A')
    client_phone = models.CharField(max_length=30, blank=True, default='')
    client_email = models.EmailField(max_length=254, blank=True, default='')
    client_address = models.CharField(max_length=255, blank=True, default='')

    # Recalculados en el servidor a partir de los ítems.
    tax_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    subtotal = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    tax_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    total = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    notes = models.TextField(blank=True, default='')
    # default (no auto_now_add) para conservar la fecha original al restaurar respaldos.
    created_at = models.DateTimeField(default=timezone.now)
    annulled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-number']
        verbose_name = 'factura'
        verbose_name_plural = 'facturas'

    @property
    def display_number(self):
        return f"FV-{self.number:04d}"

    def __str__(self):
        return f"Factura {self.display_number} - {self.client_name}"


class InvoiceItem(models.Model):
    invoice = models.ForeignKey(Invoice, related_name='items', on_delete=models.CASCADE)
    description = models.CharField(max_length=255)
    quantity = models.PositiveIntegerField(default=1)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        verbose_name = 'ítem de factura'
        verbose_name_plural = 'ítems de factura'

    @property
    def line_total(self):
        return self.quantity * self.unit_price
