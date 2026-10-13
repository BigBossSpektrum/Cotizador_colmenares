from django.contrib import admin

from .models import Client, Device, DevicePhoto, Payment, Quote, QuoteItem, ServiceOrder


class DevicePhotoInline(admin.TabularInline):
    model = DevicePhoto
    extra = 0


class DeviceInline(admin.StackedInline):
    model = Device
    extra = 0


class PaymentInline(admin.TabularInline):
    model = Payment
    extra = 0


class QuoteItemInline(admin.TabularInline):
    model = QuoteItem
    extra = 0


@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ('name', 'document', 'phone', 'updated_at')
    search_fields = ('name', 'document', 'phone')


@admin.register(ServiceOrder)
class ServiceOrderAdmin(admin.ModelAdmin):
    list_display = ('display_id', 'client_name', 'client_phone', 'status', 'cost_total', 'amount_paid', 'balance', 'created_at')
    list_filter = ('status',)
    search_fields = ('client_name', 'client_document', 'client_phone')
    inlines = [DeviceInline, PaymentInline]

    def get_queryset(self, request):
        return super().get_queryset(request).prefetch_related('payments')


@admin.register(Device)
class DeviceAdmin(admin.ModelAdmin):
    list_display = ('order', 'category', 'brand', 'model')
    inlines = [DevicePhotoInline]


@admin.register(Quote)
class QuoteAdmin(admin.ModelAdmin):
    list_display = ('display_id', 'client_name', 'client_phone', 'total_amount', 'order', 'created_at')
    search_fields = ('client_name', 'client_document', 'client_phone')
    inlines = [QuoteItemInline]
