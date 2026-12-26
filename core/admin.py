from django.contrib import admin, messages
from rest_framework.exceptions import ValidationError

from . import services
from .models import (
    Client, Device, DevicePhoto, Invoice, InvoiceItem, OrderEvent, Payment, Quote, QuoteItem, ServiceOrder,
)

admin.site.site_header = 'InRepair Tech'
admin.site.site_title = 'InRepair Admin'
admin.site.index_title = 'Administración del taller'


def money(value):
    return f'$ {value:,.0f}'.replace(',', '.')


class DevicePhotoInline(admin.TabularInline):
    model = DevicePhoto
    extra = 0


class DeviceInline(admin.StackedInline):
    model = Device
    extra = 0
    show_change_link = True


class PaymentInline(admin.TabularInline):
    model = Payment
    extra = 0


class OrderEventInline(admin.TabularInline):
    model = OrderEvent
    extra = 0


class QuoteItemInline(admin.TabularInline):
    model = QuoteItem
    extra = 0


class InvoiceItemInline(admin.TabularInline):
    """Solo lectura: los ítems de una factura emitida no se cambian."""
    model = InvoiceItem
    extra = 0
    can_delete = False
    readonly_fields = ('description', 'quantity', 'unit_price')

    def has_add_permission(self, request, obj=None):
        return False


class ServiceOrderInline(admin.TabularInline):
    model = ServiceOrder
    fk_name = 'client'
    extra = 0
    can_delete = False
    show_change_link = True
    fields = ('status', 'cost_total', 'created_at')
    readonly_fields = fields

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ('name', 'document', 'phone', 'email', 'updated_at')
    search_fields = ('name', 'document', 'phone', 'email')
    readonly_fields = ('created_at', 'updated_at')
    inlines = [ServiceOrderInline]


@admin.register(ServiceOrder)
class ServiceOrderAdmin(admin.ModelAdmin):
    list_display = (
        'order_number', 'client_name', 'client_phone', 'status',
        'total_column', 'paid_column', 'balance_column', 'created_at',
    )
    list_display_links = ('order_number', 'client_name')
    list_filter = ('status', 'created_at')
    search_fields = ('client_name', 'client_document', 'client_phone', 'tracking_code')
    date_hierarchy = 'created_at'
    readonly_fields = ('tracking_code', 'created_at')
    autocomplete_fields = ('client',)
    list_per_page = 50
    inlines = [DeviceInline, PaymentInline, OrderEventInline]

    def get_queryset(self, request):
        return super().get_queryset(request).prefetch_related('payments')

    # Igual que al borrar desde la app (OrderViewSet.perform_destroy): la cotización de
    # origen vuelve a quedar pendiente de aprobación.
    def delete_model(self, request, obj):
        Quote.objects.filter(order=obj).update(approved_at=None)
        super().delete_model(request, obj)

    def delete_queryset(self, request, queryset):
        Quote.objects.filter(order__in=queryset).update(approved_at=None)
        super().delete_queryset(request, queryset)

    @admin.display(description='Orden', ordering='id')
    def order_number(self, obj):
        return f'#{obj.display_id}'

    @admin.display(description='Total')
    def total_column(self, obj):
        return money(obj.total_due)

    @admin.display(description='Pagado')
    def paid_column(self, obj):
        return money(obj.amount_paid)

    @admin.display(description='Saldo')
    def balance_column(self, obj):
        return money(obj.balance)


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ('order', 'amount', 'method', 'note', 'created_at')
    list_filter = ('method', 'created_at')
    search_fields = ('order__client_name', 'note')
    date_hierarchy = 'created_at'
    list_select_related = ('order',)
    autocomplete_fields = ('order',)


@admin.register(OrderEvent)
class OrderEventAdmin(admin.ModelAdmin):
    list_display = ('order', 'kind', 'status', 'technician', 'is_public', 'created_at')
    list_filter = ('kind', 'status', 'is_public')
    search_fields = ('order__client_name', 'note', 'technician')
    date_hierarchy = 'created_at'
    list_select_related = ('order',)
    autocomplete_fields = ('order',)


@admin.register(Device)
class DeviceAdmin(admin.ModelAdmin):
    list_display = ('order', 'category', 'brand', 'model', 'serial_imei')
    list_filter = ('category', 'brand')
    search_fields = ('brand', 'model', 'serial_imei', 'order__client_name')
    list_select_related = ('order',)
    autocomplete_fields = ('order',)
    inlines = [DevicePhotoInline]


@admin.register(Quote)
class QuoteAdmin(admin.ModelAdmin):
    list_display = ('quote_number', 'client_name', 'client_phone', 'total_column', 'approved', 'created_at')
    list_display_links = ('quote_number', 'client_name')
    list_filter = ('created_at',)
    search_fields = ('client_name', 'client_document', 'client_phone')
    date_hierarchy = 'created_at'
    readonly_fields = ('total_amount', 'approved_at', 'created_at')
    autocomplete_fields = ('order',)
    inlines = [QuoteItemInline]

    @admin.display(description='Cotización', ordering='id')
    def quote_number(self, obj):
        return f'#{obj.display_id}'

    @admin.display(description='Total', ordering='total_amount')
    def total_column(self, obj):
        return money(obj.total_amount)

    @admin.display(description='Aprobada', boolean=True)
    def approved(self, obj):
        return obj.order_id is not None


@admin.register(Invoice)
class InvoiceAdmin(admin.ModelAdmin):
    """Las facturas se emiten desde la app y aquí quedan en solo lectura: cambiarlas a mano
    descuadraría la numeración y los totales. Lo único permitido es anularlas."""
    list_display = ('display_number', 'client_name', 'order', 'status', 'total_column', 'created_at')
    list_filter = ('status', 'created_at')
    search_fields = ('client_name', 'client_document', 'number')
    date_hierarchy = 'created_at'
    list_select_related = ('order',)
    inlines = [InvoiceItemInline]
    actions = ['annul_selected']

    def get_readonly_fields(self, request, obj=None):
        return [field.name for field in self.model._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.display(description='Total', ordering='total')
    def total_column(self, obj):
        return money(obj.total)

    @admin.action(description='Anular las facturas seleccionadas', permissions=['change'])
    def annul_selected(self, request, queryset):
        annulled = 0
        for invoice in queryset:
            try:
                services.annul_invoice(invoice)
                annulled += 1
            except ValidationError as error:
                self.message_user(request, error.detail['detail'], messages.WARNING)
        if annulled:
            self.message_user(request, f'{annulled} factura(s) anulada(s).', messages.SUCCESS)
