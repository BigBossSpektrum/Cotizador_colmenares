import csv
import json
from datetime import timedelta
from decimal import Decimal

from django.http import HttpResponse
from django.utils import timezone

from .models import Client, Device, DevicePhoto, Quote, QuoteItem, ServiceOrder


def upsert_client(name, document, phone):
    """Crea o actualiza el registro de cliente en el directorio.

    Empareja primero por documento (si no es N/A ni vacío), luego por teléfono,
    igual que hacía saveOrUpdateClient() en el JS original.
    """
    if not name or not phone:
        return None

    clean_doc = document or 'N/A'
    existing = None
    if clean_doc and clean_doc != 'N/A':
        existing = Client.objects.filter(document=clean_doc).first()
    if existing is None and phone:
        existing = Client.objects.filter(phone=phone).first()

    if existing:
        existing.name = name
        existing.document = clean_doc
        existing.phone = phone
        existing.save()
        return existing

    return Client.objects.create(name=name, document=clean_doc, phone=phone)


def create_order_from_request(data, files):
    """Crea una ServiceOrder con sus Device/DevicePhoto anidados a partir de un POST multipart.

    `data` es request.data (campos de texto, incluyendo `devices` como JSON string).
    `files` es request.FILES (archivos de fotos por equipo + firma opcional).
    """
    client_name = data.get('client_name', '').strip()
    client_document = data.get('client_document', '').strip() or 'N/A'
    client_phone = data.get('client_phone', '').strip()
    cost_total = Decimal(data.get('cost_total') or 0)
    cost_advance = Decimal(data.get('cost_advance') or 0)

    devices_raw = data.get('devices', '[]')
    devices_data = json.loads(devices_raw) if isinstance(devices_raw, str) else devices_raw

    order = ServiceOrder.objects.create(
        client_name=client_name,
        client_document=client_document,
        client_phone=client_phone,
        cost_total=cost_total,
        cost_advance=cost_advance,
        signature=files.get('signature'),
    )

    for index, device_data in enumerate(devices_data):
        device = Device.objects.create(
            order=order,
            category=device_data.get('category', ''),
            brand=device_data.get('brand', ''),
            model=device_data.get('model', ''),
            serial_imei=device_data.get('serial_imei', ''),
            pass_pattern=device_data.get('pass_pattern', ''),
            cosmetic_state=device_data.get('cosmetic_state', ''),
            accessories=device_data.get('accessories', 'Ninguno (Solo equipo)'),
            reported_issue=device_data.get('reported_issue', ''),
        )
        photos = files.getlist(f'device_{index}_photos')
        if photos:
            DevicePhoto.objects.bulk_create([
                DevicePhoto(device=device, image=photo) for photo in photos
            ])

    upsert_client(client_name, client_document, client_phone)
    return order


def create_quote_from_request(data):
    """Crea una Quote con sus QuoteItem anidados a partir de un POST JSON."""
    client_name = (data.get('client_name') or '').strip()
    client_document = (data.get('client_document') or '').strip() or 'N/A'
    client_phone = (data.get('client_phone') or '').strip()
    validity_days = data.get('validity_days') or 8
    delivery_time = (data.get('delivery_time') or '').strip()
    notes = (data.get('notes') or '').strip()
    items_data = data.get('items', [])

    total_amount = sum(
        (item.get('quantity', 1) or 1) * (item.get('unit_price', 0) or 0)
        for item in items_data
    )

    quote = Quote.objects.create(
        client_name=client_name,
        client_document=client_document,
        client_phone=client_phone,
        validity_days=validity_days,
        delivery_time=delivery_time,
        notes=notes,
        total_amount=total_amount,
    )

    QuoteItem.objects.bulk_create([
        QuoteItem(
            quote=quote,
            description=item.get('description', ''),
            quantity=item.get('quantity', 1) or 1,
            unit_price=item.get('unit_price', 0) or 0,
        )
        for item in items_data
    ])

    upsert_client(client_name, client_document, client_phone)
    return quote


def compute_stats(date_range):
    orders = ServiceOrder.objects.all()
    now = timezone.now()

    if date_range == 'today':
        orders = orders.filter(created_at__date=now.date())
    elif date_range == 'week':
        orders = orders.filter(created_at__gte=now - timedelta(days=7))
    elif date_range == 'month':
        orders = orders.filter(created_at__year=now.year, created_at__month=now.month)
    # 'all' -> sin filtro

    total_billed = sum(o.cost_total for o in orders)
    total_collected = sum(o.cost_advance for o in orders)
    total_pending_money = total_billed - total_collected
    total_orders = orders.count()
    pending_orders = orders.exclude(status='Entregado').count()
    quotes_count = Quote.objects.count()

    return {
        'total_billed': total_billed,
        'total_collected': total_collected,
        'total_pending_money': total_pending_money,
        'total_orders': total_orders,
        'pending_orders': pending_orders,
        'quotes_count': quotes_count,
    }


def export_orders_csv():
    response = HttpResponse(content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = 'attachment; filename="Reporte_Contable_InRepair.csv"'
    response.write('﻿')

    writer = csv.writer(response, delimiter=';')
    writer.writerow(['ID Orden', 'Fecha', 'Cliente', 'Documento', 'Telefono', 'Presupuesto Total', 'Abono', 'Saldo', 'Estado'])

    for order in ServiceOrder.objects.all():
        writer.writerow([
            order.display_id,
            order.created_at.strftime('%d/%m/%Y %H:%M'),
            order.client_name,
            order.client_document,
            order.client_phone,
            order.cost_total,
            order.cost_advance,
            order.balance,
            order.status,
        ])

    return response


def restore_backup_json(payload):
    """Reemplaza toda la base de datos con el contenido de un respaldo JSON.

    Limitación aceptada: solo se restauran los datos de texto/números (clientes,
    órdenes, cotizaciones, equipos, items). Las fotos y firmas no se restauran
    desde el JSON (son archivos, no texto) — si se necesitan de vuelta hay que
    copiar manualmente la carpeta media/ junto con el respaldo.
    """
    ServiceOrder.objects.all().delete()
    Quote.objects.all().delete()
    Client.objects.all().delete()

    for client_data in payload.get('clients', []):
        Client.objects.create(
            name=client_data.get('name', ''),
            document=client_data.get('document', 'N/A'),
            phone=client_data.get('phone', ''),
        )

    for order_data in payload.get('orders', []):
        order = ServiceOrder.objects.create(
            client_name=order_data.get('client_name', ''),
            client_document=order_data.get('client_document', 'N/A'),
            client_phone=order_data.get('client_phone', ''),
            cost_total=order_data.get('cost_total', 0),
            cost_advance=order_data.get('cost_advance', 0),
            status=order_data.get('status', 'Recibido'),
        )
        for device_data in order_data.get('devices', []):
            Device.objects.create(
                order=order,
                category=device_data.get('category', ''),
                brand=device_data.get('brand', ''),
                model=device_data.get('model', ''),
                serial_imei=device_data.get('serial_imei', ''),
                pass_pattern=device_data.get('pass_pattern', ''),
                cosmetic_state=device_data.get('cosmetic_state', ''),
                accessories=device_data.get('accessories', 'Ninguno (Solo equipo)'),
                reported_issue=device_data.get('reported_issue', ''),
            )

    for quote_data in payload.get('quotes', []):
        quote = Quote.objects.create(
            client_name=quote_data.get('client_name', ''),
            client_document=quote_data.get('client_document', 'N/A'),
            client_phone=quote_data.get('client_phone', ''),
            validity_days=quote_data.get('validity_days', 8),
            delivery_time=quote_data.get('delivery_time', ''),
            notes=quote_data.get('notes', ''),
            total_amount=quote_data.get('total_amount', 0),
        )
        QuoteItem.objects.bulk_create([
            QuoteItem(
                quote=quote,
                description=item.get('description', ''),
                quantity=item.get('quantity', 1),
                unit_price=item.get('unit_price', 0),
            )
            for item in quote_data.get('items', [])
        ])


def export_backup_json():
    from .serializers import ClientSerializer, OrderSerializer, QuoteSerializer

    data = {
        'orders': OrderSerializer(ServiceOrder.objects.all(), many=True).data,
        'quotes': QuoteSerializer(Quote.objects.all(), many=True).data,
        'clients': ClientSerializer(Client.objects.all(), many=True).data,
        'exportDate': timezone.now().isoformat(),
    }

    response = HttpResponse(
        json.dumps(data, indent=2, default=str),
        content_type='application/json; charset=utf-8',
    )
    response['Content-Disposition'] = 'attachment; filename="InRepair_Backup.json"'
    return response
