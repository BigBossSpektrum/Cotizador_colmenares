import csv
import json
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import (
    INVOICE_TAX_RATES,
    ORDER_STATUS_CHOICES,
    Client,
    Device,
    DevicePhoto,
    Invoice,
    InvoiceItem,
    OrderEvent,
    Payment,
    Quote,
    QuoteItem,
    ServiceOrder,
)

VALID_STATUSES = {value for value, _ in ORDER_STATUS_CHOICES}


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

    client = Client.objects.create(name=name, document=clean_doc, phone=phone)
    link_unassigned_orders(client)
    return client


def link_unassigned_orders(client):
    """Asigna a un cliente recién creado las órdenes sin cliente que tengan su documento o
    su teléfono (por ejemplo, las de un cliente que se borró y se vuelve a registrar)."""
    match = Q(client_phone=client.phone) if client.phone else Q(pk__in=[])
    if client.document and client.document != 'N/A':
        match |= Q(client_document=client.document)
    return ServiceOrder.objects.filter(client__isnull=True).filter(match).update(client=client)


def find_client(document, phone):
    """Cliente del directorio que corresponde a estos datos: por documento y luego por teléfono."""
    if document and document != 'N/A':
        client = Client.objects.filter(document=document).first()
        if client:
            return client
    return Client.objects.filter(phone=phone).first() if phone else None


def index_orders_by_client():
    """Agrupa las órdenes por su cliente del directorio: {client_id: [ServiceOrder, ...]}."""
    index = {}
    for order in ServiceOrder.objects.filter(client__isnull=False).prefetch_related('payments'):
        index.setdefault(order.client_id, []).append(order)
    return index


@transaction.atomic
def create_order_from_request(data, files):
    """Crea una ServiceOrder con sus Device/DevicePhoto anidados a partir de un POST multipart.

    `data` es request.data (campos de texto, incluyendo `devices` como JSON string).
    `files` es request.FILES (archivos de fotos por equipo + firma opcional).
    Si trae `quote_id`, la orden aprueba esa cotización y queda enlazada a ella.
    """
    client_name = data.get('client_name', '').strip()
    client_document = data.get('client_document', '').strip() or 'N/A'
    client_phone = data.get('client_phone', '').strip()
    cost_total = Decimal(data.get('cost_total') or 0)
    cost_advance = Decimal(data.get('cost_advance') or 0)

    devices_raw = data.get('devices', '[]')
    devices_data = json.loads(devices_raw) if isinstance(devices_raw, str) else devices_raw

    quote = None
    quote_id = data.get('quote_id')
    if quote_id:
        # Bloqueo para que dos equipos no aprueben la misma cotización a la vez.
        quote = Quote.objects.select_for_update().filter(pk=quote_id).first()
        if quote is None:
            raise ValidationError({'quote_id': 'La cotización ya no existe.'})
        if quote.order_id is not None:
            raise ValidationError({
                'quote_id': f'La cotización #{quote.display_id} ya fue aprobada en la orden #{quote.order.display_id}.',
            })

    order = ServiceOrder.objects.create(
        client_name=client_name,
        client_document=client_document,
        client_phone=client_phone,
        cost_total=cost_total,
        signature=files.get('signature'),
    )

    if cost_advance > 0:
        Payment.objects.create(
            order=order,
            amount=cost_advance,
            method=data.get('advance_method') or 'Transferencia / Bre-B',
            note='Abono inicial',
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

    if quote is not None:
        quote.order = order
        quote.approved_at = timezone.now()
        quote.save(update_fields=['order', 'approved_at'])

    OrderEvent.objects.create(
        order=order, kind='status', status=order.status, note='Equipo recibido en el taller',
    )

    client = upsert_client(client_name, client_document, client_phone)
    if client is not None and order.client_id != client.id:
        order.client = client
        order.save(update_fields=['client'])
    return order


# --- SEGUIMIENTO DE REPARACIONES ---

@transaction.atomic
def add_order_event(order, data):
    """Agrega un evento a la línea de tiempo de la orden.

    Si trae un `status` distinto al actual, cambia el estado de la orden y el evento queda
    como cambio de estado (la nota es opcional). Si no, es una nota y el texto es obligatorio.
    """
    new_status = (data.get('status') or '').strip()
    note = (data.get('note') or '').strip()
    technician = (data.get('technician') or '').strip()[:100]
    is_public = data.get('is_public', True)
    if isinstance(is_public, str):
        is_public = is_public.lower() not in ('false', '0', 'no', '')

    if new_status and new_status not in VALID_STATUSES:
        raise ValidationError({'status': f'Estado no válido: {new_status}.'})

    if new_status and new_status != order.status:
        order.status = new_status
        order.save(update_fields=['status'])
        kind = 'status'
    elif note:
        kind = 'note'
    else:
        raise ValidationError({'note': 'Escribe una nota o elige un estado diferente al actual.'})

    return OrderEvent.objects.create(
        order=order, kind=kind, status=order.status, note=note,
        technician=technician, is_public=bool(is_public),
    )


def tracking_payload(order):
    """Lo que ve el cliente en la página de seguimiento. No incluye documento, teléfono,
    contraseñas, IMEI, fotos ni notas internas."""
    first_name = (order.client_name or '').split(' ')[0]
    return {
        'display_id': order.display_id,
        'client_first_name': first_name,
        'status': order.status,
        'created_at': order.created_at,
        'devices': [
            {'category': d.category, 'brand': d.brand, 'model': d.model}
            for d in order.devices.all()
        ],
        'cost_total': order.total_due,
        'balance': order.balance,
        'events': [
            {
                'kind': e.kind,
                'status': e.status,
                'note': e.note,
                'technician': e.technician,
                'created_at': e.created_at,
            }
            for e in order.events.all() if e.is_public
        ],
    }


# --- FACTURAS ---

def _money(value, field):
    try:
        amount = Decimal(str(value if value not in (None, '') else 0))
    except InvalidOperation:
        raise ValidationError({field: 'Valor numérico no válido.'})
    if amount < 0:
        raise ValidationError({field: 'El valor no puede ser negativo.'})
    return amount


def _invoice_items(items_data):
    if not items_data:
        raise ValidationError({'items': 'La factura necesita al menos un ítem.'})
    items = []
    for item in items_data:
        description = (item.get('description') or '').strip()
        if not description:
            raise ValidationError({'items': 'Cada ítem necesita una descripción.'})
        try:
            raw_quantity = item.get('quantity')
            quantity = 1 if raw_quantity in (None, '') else int(raw_quantity)
        except (TypeError, ValueError):
            raise ValidationError({'items': 'Cantidad no válida.'})
        if quantity < 1:
            raise ValidationError({'items': 'La cantidad mínima es 1.'})
        items.append((description[:255], quantity, _money(item.get('unit_price'), 'items')))
    return items


@transaction.atomic
def create_invoice_from_request(data):
    """Emite la factura de una orden pagada en su totalidad. Totales e IVA se calculan aquí,
    no en el navegador. Una orden solo puede tener una factura vigente: para corregirla se
    anula y se emite otra."""
    order_id = data.get('order_id')
    order = ServiceOrder.objects.select_for_update().filter(pk=order_id).first() if order_id else None
    if order is None:
        raise ValidationError({'order_id': 'La orden no existe.'})

    # Solo se factura lo que ya está pagado. Con saldo pendiente, el taller entrega una
    # actualización de pagos (documento sin número que se arma en la interfaz).
    if order.balance > 0:
        raise ValidationError({
            'order_id': (
                f'La orden #{order.display_id} tiene un saldo pendiente de '
                f'${order.balance:,.0f}'.replace(',', '.') + '. Solo se factura cuando esté pagada en su totalidad.'
            ),
        })

    # Tampoco se factura a un cliente que debe en otra de sus órdenes: primero se pone al día.
    if order.client_id:
        owing = [
            o for o in ServiceOrder.objects.filter(client_id=order.client_id).exclude(pk=order.pk).prefetch_related('payments')
            if o.balance > 0
        ]
        if owing:
            detail = ', '.join(_cop(f'#{o.display_id} (${o.balance:,.0f})') for o in sorted(owing, key=lambda o: o.id))
            raise ValidationError({'order_id': (
                f'El cliente tiene saldo pendiente en {"la orden" if len(owing) == 1 else "las órdenes"} {detail}. '
                'Solo se factura cuando el cliente esté al día.'
            )})

    active = order.invoices.filter(status='Emitida').first()
    if active:
        raise ValidationError({
            'order_id': f'La orden #{order.display_id} ya tiene la factura {active.display_number}. Anúlala para emitir otra.',
        })

    tax_rate = _money(data.get('tax_rate'), 'tax_rate')
    if tax_rate not in INVOICE_TAX_RATES:
        raise ValidationError({'tax_rate': 'El IVA debe ser 0% o 19%.'})
    # El IVA se suma encima del precio, así que primero tiene que estar en la orden y pagado.
    if tax_rate != order.tax_rate:
        if tax_rate > 0:
            raise ValidationError({'tax_rate': (
                f'La orden #{order.display_id} no tiene IVA. Súmalo a la orden y registra el pago '
                'del IVA antes de facturar con IVA.'
            )})
        raise ValidationError({'tax_rate': (
            f'La orden #{order.display_id} tiene IVA del {order.tax_rate:.0f}%: la factura debe llevar el mismo IVA.'
        )})

    items = _invoice_items(data.get('items') or [])
    cents = Decimal('0.01')
    subtotal = sum((qty * price for _, qty, price in items), Decimal('0')).quantize(cents)
    tax_amount = (subtotal * tax_rate / 100).quantize(cents, rounding=ROUND_HALF_UP)
    # No se factura más de lo que el cliente pagó.
    if subtotal + tax_amount > order.amount_paid:
        raise ValidationError({'items': (
            _cop(f'El total de la factura (${subtotal + tax_amount:,.0f}) supera lo pagado en la orden ')
            + _cop(f'(${order.amount_paid:,.0f}).')
        )})

    client = find_client(order.client_document, order.client_phone)
    last = Invoice.objects.order_by('-number').values_list('number', flat=True).first() or 0

    invoice = Invoice.objects.create(
        number=last + 1,
        order=order,
        client_name=order.client_name,
        client_document=order.client_document,
        client_phone=order.client_phone,
        client_email=client.email if client else '',
        client_address=client.address if client else '',
        tax_rate=tax_rate,
        subtotal=subtotal,
        tax_amount=tax_amount,
        total=subtotal + tax_amount,
        notes=(data.get('notes') or '').strip(),
    )
    InvoiceItem.objects.bulk_create([
        InvoiceItem(invoice=invoice, description=desc, quantity=qty, unit_price=price)
        for desc, qty, price in items
    ])
    return invoice


def _cop(text):
    # 1,234,567 -> 1.234.567 (formato colombiano)
    return text.replace(',', '.')


def set_order_tax(order, data):
    """Suma o quita el IVA de una orden. Con IVA, el saldo sube y el cliente debe pagarlo
    antes de facturar."""
    tax_rate = _money(data.get('tax_rate'), 'tax_rate')
    if tax_rate not in INVOICE_TAX_RATES:
        raise ValidationError({'tax_rate': 'El IVA debe ser 0% o 19%.'})
    active = order.invoices.filter(status='Emitida').first()
    if active:
        raise ValidationError({'tax_rate': (
            f'La orden #{order.display_id} ya tiene la factura {active.display_number}. '
            'Anúlala para cambiar el IVA.'
        )})
    new_total = order.cost_total + (order.cost_total * tax_rate / 100).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    if order.amount_paid > new_total:
        raise ValidationError({'tax_rate': _cop(
            f'El cliente ya pagó ${order.amount_paid:,.0f}, más que el total sin IVA (${new_total:,.0f}). '
            'Elimina el pago sobrante antes de quitar el IVA.'
        )})
    order.tax_rate = tax_rate
    order.save(update_fields=['tax_rate'])
    return order


def annul_invoice(invoice):
    if invoice.status == 'Anulada':
        raise ValidationError({'detail': f'La factura {invoice.display_number} ya está anulada.'})
    invoice.status = 'Anulada'
    invoice.annulled_at = timezone.now()
    invoice.save(update_fields=['status', 'annulled_at'])
    return invoice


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


def _filter_by_range(queryset, date_range):
    now = timezone.now()
    if date_range == 'today':
        return queryset.filter(created_at__date=now.date())
    if date_range == 'week':
        return queryset.filter(created_at__gte=now - timedelta(days=7))
    if date_range == 'month':
        return queryset.filter(created_at__year=now.year, created_at__month=now.month)
    return queryset  # 'all' -> sin filtro


def compute_stats(date_range):
    orders = _filter_by_range(ServiceOrder.objects.prefetch_related('payments'), date_range)
    # Lo cobrado se cuenta por la fecha en que entró el dinero, no por la fecha de la orden:
    # un saldo pagado hoy de una orden del mes pasado suma en "hoy".
    payments = _filter_by_range(Payment.objects.all(), date_range)

    total_billed = sum(o.total_due for o in orders)
    total_collected = sum(p.amount for p in payments)
    # Lo que aún deben las órdenes del periodo, con todos sus pagos a la fecha.
    total_pending_money = sum(o.balance for o in orders)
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
    writer.writerow(['ID Orden', 'Fecha', 'Cliente', 'Documento', 'Telefono', 'Presupuesto', 'IVA', 'Total con IVA', 'Pagado', 'Saldo', 'Estado'])

    for order in ServiceOrder.objects.prefetch_related('payments'):
        writer.writerow([
            order.display_id,
            order.created_at.strftime('%d/%m/%Y %H:%M'),
            order.client_name,
            order.client_document,
            order.client_phone,
            order.cost_total,
            order.tax_amount,
            order.total_due,
            order.amount_paid,
            order.balance,
            order.status,
        ])

    return response


@transaction.atomic
def restore_backup_json(payload):
    """Reemplaza toda la base de datos con el contenido de un respaldo JSON.

    Limitación aceptada: solo se restauran los datos de texto/números (clientes,
    órdenes, cotizaciones, equipos, items). Las fotos y firmas no se restauran
    desde el JSON (son archivos, no texto) — si se necesitan de vuelta hay que
    copiar manualmente la carpeta media/ junto con el respaldo.
    """
    Invoice.objects.all().delete()
    ServiceOrder.objects.all().delete()
    Quote.objects.all().delete()
    Client.objects.all().delete()

    clients_by_old_id = {}
    for client_data in payload.get('clients', []):
        client = Client.objects.create(
            name=client_data.get('name', ''),
            document=client_data.get('document', 'N/A'),
            phone=client_data.get('phone', ''),
            email=client_data.get('email', ''),
            address=client_data.get('address', ''),
            notes=client_data.get('notes', ''),
        )
        if 'id' in client_data:
            clients_by_old_id[client_data['id']] = client

    # Los ids cambian al restaurar: se mapea id del respaldo -> orden nueva para
    # reconstruir el enlace cotización aprobada -> orden.
    orders_by_old_id = {}
    for order_data in payload.get('orders', []):
        order = ServiceOrder.objects.create(
            client_name=order_data.get('client_name', ''),
            client_document=order_data.get('client_document', 'N/A'),
            client_phone=order_data.get('client_phone', ''),
            cost_total=order_data.get('cost_total', 0),
            tax_rate=order_data.get('tax_rate') or 0,
            status=order_data.get('status', 'Recibido'),
            # Se conserva el código para que los enlaces de seguimiento ya enviados sigan funcionando.
            tracking_code=order_data.get('tracking_code') or None,
            # Respaldo con enlace: se respeta. Respaldo anterior: se busca por documento/teléfono.
            client=(
                clients_by_old_id.get(order_data.get('client_id'))
                or find_client(order_data.get('client_document', 'N/A'), order_data.get('client_phone', ''))
            ),
        )
        if 'id' in order_data:
            orders_by_old_id[order_data['id']] = order
        if 'created_at' in order_data:
            # created_at es auto_now_add: se corrige después de crear para conservar la fecha original.
            ServiceOrder.objects.filter(pk=order.pk).update(created_at=order_data['created_at'])

        if 'payments' in order_data:
            payments_data = order_data['payments']
        elif Decimal(str(order_data.get('cost_advance') or 0)) > 0:
            # Respaldo anterior al historial de pagos: el abono pasa a ser el primer pago.
            payments_data = [{
                'amount': order_data['cost_advance'],
                'method': 'Transferencia / Bre-B',
                'note': 'Abono inicial',
                'created_at': order_data.get('created_at'),
            }]
        else:
            payments_data = []
        Payment.objects.bulk_create([
            Payment(
                order=order,
                amount=payment_data.get('amount', 0),
                method=payment_data.get('method', 'Efectivo'),
                note=payment_data.get('note', ''),
                created_at=payment_data.get('created_at') or timezone.now(),
            )
            for payment_data in payments_data
        ])
        if 'events' in order_data:
            events_data = order_data['events']
        else:
            # Respaldo anterior al seguimiento: la línea de tiempo arranca con el estado actual.
            events_data = [{'kind': 'status', 'status': order.status, 'created_at': order_data.get('created_at')}]
        OrderEvent.objects.bulk_create([
            OrderEvent(
                order=order,
                kind=event_data.get('kind', 'note'),
                status=event_data.get('status', ''),
                note=event_data.get('note', ''),
                technician=event_data.get('technician', ''),
                is_public=event_data.get('is_public', True),
                created_at=event_data.get('created_at') or timezone.now(),
            )
            for event_data in events_data
        ])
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
        approved_order = orders_by_old_id.get(quote_data.get('order_id'))
        quote = Quote.objects.create(
            client_name=quote_data.get('client_name', ''),
            client_document=quote_data.get('client_document', 'N/A'),
            client_phone=quote_data.get('client_phone', ''),
            validity_days=quote_data.get('validity_days', 8),
            delivery_time=quote_data.get('delivery_time', ''),
            notes=quote_data.get('notes', ''),
            total_amount=quote_data.get('total_amount', 0),
            order=approved_order,
            approved_at=quote_data.get('approved_at') if approved_order else None,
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

    for invoice_data in payload.get('invoices', []):
        invoice = Invoice.objects.create(
            number=invoice_data['number'],
            order=orders_by_old_id.get(invoice_data.get('order_id')),
            status=invoice_data.get('status', 'Emitida'),
            client_name=invoice_data.get('client_name', ''),
            client_document=invoice_data.get('client_document', 'N/A'),
            client_phone=invoice_data.get('client_phone', ''),
            client_email=invoice_data.get('client_email', ''),
            client_address=invoice_data.get('client_address', ''),
            tax_rate=invoice_data.get('tax_rate', 0),
            subtotal=invoice_data.get('subtotal', 0),
            tax_amount=invoice_data.get('tax_amount', 0),
            total=invoice_data.get('total', 0),
            notes=invoice_data.get('notes', ''),
            created_at=invoice_data.get('created_at') or timezone.now(),
            annulled_at=invoice_data.get('annulled_at'),
        )
        InvoiceItem.objects.bulk_create([
            InvoiceItem(
                invoice=invoice,
                description=item.get('description', ''),
                quantity=item.get('quantity', 1),
                unit_price=item.get('unit_price', 0),
            )
            for item in invoice_data.get('items', [])
        ])


def export_backup_json():
    from .serializers import ClientSerializer, InvoiceSerializer, OrderSerializer, QuoteSerializer

    data = {
        'orders': OrderSerializer(
            ServiceOrder.objects.prefetch_related('devices__photos', 'payments', 'events', 'invoices'), many=True,
        ).data,
        'invoices': InvoiceSerializer(
            Invoice.objects.select_related('order').prefetch_related('items', 'order__payments'), many=True,
        ).data,
        'quotes': QuoteSerializer(Quote.objects.select_related('order').prefetch_related('items'), many=True).data,
        'clients': ClientSerializer(Client.objects.all(), many=True).data,
        'exportDate': timezone.now().isoformat(),
    }

    response = HttpResponse(
        json.dumps(data, indent=2, default=str),
        content_type='application/json; charset=utf-8',
    )
    response['Content-Disposition'] = 'attachment; filename="InRepair_Backup.json"'
    return response
