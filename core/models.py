from decimal import Decimal

from django.db import models
from django.utils import timezone

ORDER_STATUS_CHOICES = [
    ('Recibido', 'Recibido'),
    ('En Reparación', 'En Reparación'),
    ('Listo', 'Listo'),
    ('Entregado', 'Entregado'),
]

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

    def __str__(self):
        return self.name


class ServiceOrder(models.Model):
    # Copia del cliente al momento de la orden (no FK) para igualar el comportamiento
    # original: la orden conserva sus propios datos aunque el cliente cambie después.
    client_name = models.CharField(max_length=200)
    client_document = models.CharField(max_length=50, blank=True, default='N/A')
    client_phone = models.CharField(max_length=30)

    created_at = models.DateTimeField(auto_now_add=True)

    cost_total = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    status = models.CharField(max_length=20, choices=ORDER_STATUS_CHOICES, default='Recibido')
    signature = models.ImageField(upload_to='signatures/%Y/%m/', blank=True, null=True)

    class Meta:
        ordering = ['-created_at']

    @property
    def display_id(self):
        # Replica la numeración "bonita" (1001, 1002, ...) del prototipo original.
        return self.id + 1000

    @property
    def amount_paid(self):
        # Se suma en Python (no con aggregate) para aprovechar el prefetch de `payments`.
        return sum((p.amount for p in self.payments.all()), Decimal('0'))

    @property
    def balance(self):
        return self.cost_total - self.amount_paid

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

    def __str__(self):
        return f"Pago ${self.amount} - Orden #{self.order.display_id}"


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

    def __str__(self):
        return f"{self.brand} {self.model}"


class DevicePhoto(models.Model):
    device = models.ForeignKey(Device, related_name='photos', on_delete=models.CASCADE)
    image = models.ImageField(upload_to='device_photos/%Y/%m/')
    uploaded_at = models.DateTimeField(auto_now_add=True)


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

    @property
    def line_total(self):
        return self.quantity * self.unit_price
