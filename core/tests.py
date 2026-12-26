import json
from datetime import timedelta
from decimal import Decimal

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TransactionTestCase
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Client, Invoice, OrderEvent, Payment, Quote, ServiceOrder


class PaymentTests(APITestCase):
    def create_order(self, total='100000', advance='30000'):
        response = self.client.post('/api/orders/', {
            'client_name': 'Ana',
            'client_phone': '3001234567',
            'cost_total': total,
            'cost_advance': advance,
            'devices': json.dumps([{'category': 'Tablet', 'brand': 'Apple', 'model': 'iPad', 'reported_issue': 'Pantalla'}]),
        }, format='multipart')
        self.assertEqual(response.status_code, 201)
        return response.data

    def test_initial_advance_becomes_first_payment(self):
        order = self.create_order()
        self.assertEqual(Decimal(order['amount_paid']), Decimal('30000'))
        self.assertEqual(Decimal(order['balance']), Decimal('70000'))
        self.assertEqual(len(order['payments']), 1)
        self.assertEqual(order['payments'][0]['note'], 'Abono inicial')

    def test_order_without_advance_has_no_payments(self):
        order = self.create_order(advance='0')
        self.assertEqual(order['payments'], [])
        self.assertEqual(Decimal(order['balance']), Decimal('100000'))

    def test_register_partial_and_final_payment(self):
        order = self.create_order()
        url = f"/api/orders/{order['id']}/payments/"

        response = self.client.post(url, {'amount': '20000', 'method': 'Efectivo'}, format='json')
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Decimal(response.data['balance']), Decimal('50000'))

        response = self.client.post(url, {'amount': '50000', 'method': 'Tarjeta'}, format='json')
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Decimal(response.data['balance']), Decimal('0'))
        self.assertEqual(len(response.data['payments']), 3)

    def test_rejects_payment_above_balance(self):
        order = self.create_order()
        response = self.client.post(f"/api/orders/{order['id']}/payments/", {'amount': '70001'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Payment.objects.count(), 1)

    def test_rejects_zero_or_negative_payment(self):
        order = self.create_order()
        for amount in ('0', '-10'):
            response = self.client.post(f"/api/orders/{order['id']}/payments/", {'amount': amount}, format='json')
            self.assertEqual(response.status_code, 400)

    def test_rejects_invalid_method(self):
        order = self.create_order()
        response = self.client.post(f"/api/orders/{order['id']}/payments/", {'amount': '1000', 'method': 'Bitcoin'}, format='json')
        self.assertEqual(response.status_code, 400)

    def test_delete_payment_restores_balance(self):
        order = self.create_order()
        payment_id = order['payments'][0]['id']
        response = self.client.delete(f"/api/orders/{order['id']}/payments/{payment_id}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Decimal(response.data['balance']), Decimal('100000'))

    def test_cannot_delete_payment_of_another_order(self):
        order_a = self.create_order()
        order_b = self.create_order()
        payment_id = order_a['payments'][0]['id']
        response = self.client.delete(f"/api/orders/{order_b['id']}/payments/{payment_id}/")
        self.assertEqual(response.status_code, 404)
        self.assertTrue(Payment.objects.filter(pk=payment_id).exists())

    def test_stats_count_collected_by_payment_date(self):
        old = self.create_order()
        ServiceOrder.objects.filter(pk=old['id']).update(created_at=timezone.now() - timedelta(days=60))
        Payment.objects.filter(order_id=old['id']).update(created_at=timezone.now() - timedelta(days=60))
        # El saldo de la orden vieja se paga hoy.
        self.client.post(f"/api/orders/{old['id']}/payments/", {'amount': '70000'}, format='json')

        today = self.client.get('/api/stats/?range=today').data
        self.assertEqual(Decimal(today['total_billed']), Decimal('0'))
        self.assertEqual(Decimal(today['total_collected']), Decimal('70000'))

        everything = self.client.get('/api/stats/?range=all').data
        self.assertEqual(Decimal(everything['total_billed']), Decimal('100000'))
        self.assertEqual(Decimal(everything['total_collected']), Decimal('100000'))
        self.assertEqual(Decimal(everything['total_pending_money']), Decimal('0'))

    def test_backup_roundtrip_keeps_payments(self):
        order = self.create_order()
        self.client.post(f"/api/orders/{order['id']}/payments/", {'amount': '20000', 'method': 'Efectivo'}, format='json')
        backup = self.client.get('/api/backup/export/').content

        response = self.client.post('/api/backup/import/', {
            'file': SimpleUploadedFile('backup.json', backup, content_type='application/json'),
        }, format='multipart')
        self.assertEqual(response.status_code, 200)

        restored = ServiceOrder.objects.get()
        self.assertEqual(restored.amount_paid, Decimal('50000'))
        self.assertEqual(list(restored.payments.values_list('method', flat=True)), ['Transferencia / Bre-B', 'Efectivo'])

    def test_restore_old_backup_converts_advance_to_payment(self):
        old_backup = json.dumps({'orders': [{
            'client_name': 'Ana', 'client_phone': '300', 'cost_total': '100000',
            'cost_advance': '40000', 'status': 'Listo', 'devices': [],
        }]}).encode()
        self.client.post('/api/backup/import/', {
            'file': SimpleUploadedFile('backup.json', old_backup, content_type='application/json'),
        }, format='multipart')

        restored = ServiceOrder.objects.get()
        self.assertEqual(restored.amount_paid, Decimal('40000'))
        self.assertEqual(restored.balance, Decimal('60000'))


class ClientTests(APITestCase):
    def create_client(self, **overrides):
        data = {'name': 'Ana Pérez', 'document': '1018', 'phone': '3001234567', 'email': 'ana@example.com', 'address': 'Calle 1'}
        data.update(overrides)
        return self.client.post('/api/clients/', data, format='json')

    def test_create_and_edit_client(self):
        response = self.create_client()
        self.assertEqual(response.status_code, 201)
        client_id = response.data['id']

        response = self.client.patch(f'/api/clients/{client_id}/', {'address': 'Carrera 2', 'notes': 'Cliente frecuente'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['address'], 'Carrera 2')
        self.assertEqual(response.data['email'], 'ana@example.com')

    def test_requires_name_and_phone(self):
        self.assertEqual(self.client.post('/api/clients/', {'name': 'Ana'}, format='json').status_code, 400)
        self.assertEqual(self.client.post('/api/clients/', {'name': '  ', 'phone': '300'}, format='json').status_code, 400)

    def test_missing_document_is_stored_as_na(self):
        response = self.create_client(document='')
        self.assertEqual(response.data['document'], 'N/A')
        # Dos clientes sin documento no chocan entre sí.
        self.assertEqual(self.create_client(document='', phone='3110000000').status_code, 201)

    def test_rejects_duplicate_document_or_phone(self):
        self.create_client()
        self.assertEqual(self.create_client(phone='3119999999').status_code, 400)
        self.assertEqual(self.create_client(document='999').status_code, 400)

    def test_editing_keeps_own_document_and_phone(self):
        client_id = self.create_client().data['id']
        response = self.client.patch(f'/api/clients/{client_id}/', {'document': '1018', 'phone': '3001234567'}, format='json')
        self.assertEqual(response.status_code, 200)

    def test_rejects_invalid_email(self):
        self.assertEqual(self.create_client(email='no-es-correo').status_code, 400)

    def test_client_shows_orders_and_pending_balance(self):
        client_id = self.create_client().data['id']
        for total, advance in (('100000', '30000'), ('50000', '50000')):
            self.client.post('/api/orders/', {
                'client_name': 'Ana Pérez', 'client_document': '1018', 'client_phone': '3001234567',
                'cost_total': total, 'cost_advance': advance, 'devices': '[]',
            }, format='multipart')

        data = self.client.get(f'/api/clients/{client_id}/').data
        self.assertEqual(data['orders_count'], 2)
        self.assertEqual(Decimal(data['pending_balance']), Decimal('70000'))
        # La orden actualiza el directorio sin borrar los datos extra.
        self.assertEqual(data['email'], 'ana@example.com')

    def test_deleting_client_keeps_orders(self):
        client_id = self.create_client().data['id']
        self.client.post('/api/orders/', {
            'client_name': 'Ana Pérez', 'client_document': '1018', 'client_phone': '3001234567',
            'cost_total': '1000', 'devices': '[]',
        }, format='multipart')
        self.assertEqual(self.client.delete(f'/api/clients/{client_id}/').status_code, 204)
        self.assertEqual(ServiceOrder.objects.count(), 1)

    def test_backup_roundtrip_keeps_client_details(self):
        self.create_client(notes='Prefiere WhatsApp')
        backup = self.client.get('/api/backup/export/').content
        self.client.post('/api/backup/import/', {
            'file': SimpleUploadedFile('backup.json', backup, content_type='application/json'),
        }, format='multipart')
        restored = Client.objects.get()
        self.assertEqual((restored.email, restored.address, restored.notes), ('ana@example.com', 'Calle 1', 'Prefiere WhatsApp'))


class QuoteApprovalTests(APITestCase):
    def create_quote(self):
        response = self.client.post('/api/quotes/', {
            'client_name': 'Ana Pérez', 'client_document': '1018', 'client_phone': '3001234567',
            'items': [{'description': 'Cambio de pantalla', 'quantity': 1, 'unit_price': 250000}],
        }, format='json')
        self.assertEqual(response.status_code, 201)
        return response.data

    def create_order(self, quote_id=None, total='250000'):
        data = {
            'client_name': 'Ana Pérez', 'client_document': '1018', 'client_phone': '3001234567',
            'cost_total': total, 'devices': '[]',
        }
        if quote_id is not None:
            data['quote_id'] = str(quote_id)
        return self.client.post('/api/orders/', data, format='multipart')

    def test_new_quote_is_pending(self):
        quote = self.create_quote()
        self.assertIsNone(quote['order_id'])
        self.assertIsNone(quote['approved_at'])

    def test_order_from_quote_approves_it(self):
        quote = self.create_quote()
        response = self.create_order(quote['id'])
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data['quote_display_id'], quote['display_id'])

        updated = self.client.get(f"/api/quotes/{quote['id']}/").data
        self.assertEqual(updated['order_id'], response.data['id'])
        self.assertEqual(updated['order_display_id'], response.data['display_id'])
        self.assertIsNotNone(updated['approved_at'])

    def test_quote_cannot_be_approved_twice(self):
        quote = self.create_quote()
        self.create_order(quote['id'])
        response = self.create_order(quote['id'])
        self.assertEqual(response.status_code, 400)
        self.assertIn('ya fue aprobada', str(response.data))
        self.assertEqual(ServiceOrder.objects.count(), 1)

    def test_missing_quote_creates_nothing(self):
        response = self.create_order(9999)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(ServiceOrder.objects.count(), 0)

    def test_order_without_quote_still_works(self):
        response = self.create_order()
        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.data['quote_display_id'])

    def test_deleting_order_returns_quote_to_pending(self):
        quote = self.create_quote()
        order = self.create_order(quote['id']).data
        self.client.delete(f"/api/orders/{order['id']}/")
        updated = self.client.get(f"/api/quotes/{quote['id']}/").data
        self.assertIsNone(updated['order_id'])
        self.assertIsNone(updated['approved_at'])
        self.assertEqual(self.create_order(quote['id']).status_code, 201)

    def test_backup_roundtrip_keeps_approval(self):
        quote = self.create_quote()
        self.create_order(total='10000')  # orden suelta para que los ids no coincidan por casualidad
        self.create_order(quote['id'])
        backup = self.client.get('/api/backup/export/').content
        self.client.post('/api/backup/import/', {
            'file': SimpleUploadedFile('backup.json', backup, content_type='application/json'),
        }, format='multipart')

        restored = Quote.objects.get()
        self.assertIsNotNone(restored.order)
        self.assertEqual(restored.order.cost_total, Decimal('250000'))
        self.assertEqual(ServiceOrder.objects.filter(quote__isnull=True).count(), 1)


def post_order(api, phone='3001234567', total='100000', advance='0', document=''):
    response = api.post('/api/orders/', {
        'client_name': 'Ana Ruiz',
        'client_document': document,
        'client_phone': phone,
        'cost_total': total,
        'cost_advance': advance,
        'devices': json.dumps([{
            'category': 'Tablet', 'brand': 'Apple', 'model': 'iPad',
            'serial_imei': 'IMEI-SECRETO', 'pass_pattern': '1234', 'reported_issue': 'Pantalla',
        }]),
    }, format='multipart')
    assert response.status_code == 201, response.data
    return response.data


class TrackingTests(APITestCase):
    def test_new_order_has_code_and_initial_event(self):
        order = post_order(self.client)
        self.assertEqual(len(order['tracking_code']), 8)
        self.assertEqual(len(order['events']), 1)
        self.assertEqual(order['events'][0]['kind'], 'status')
        self.assertEqual(order['events'][0]['status'], 'Recibido')

    def test_status_change_is_recorded(self):
        order = post_order(self.client)
        response = self.client.patch(f"/api/orders/{order['id']}/", {'status': 'En Diagnóstico'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['status'], 'En Diagnóstico')
        self.assertEqual([e['status'] for e in response.data['events']], ['Recibido', 'En Diagnóstico'])

    def test_same_status_does_not_duplicate_event(self):
        order = post_order(self.client)
        response = self.client.patch(f"/api/orders/{order['id']}/", {'status': 'Recibido'}, format='json')
        self.assertEqual(len(response.data['events']), 1)

    def test_rejects_unknown_status(self):
        order = post_order(self.client)
        response = self.client.patch(f"/api/orders/{order['id']}/", {'status': 'Perdido'}, format='json')
        self.assertEqual(response.status_code, 400)

    def test_add_note_and_status_with_note(self):
        order = post_order(self.client)
        url = f"/api/orders/{order['id']}/events/"
        response = self.client.post(url, {'note': 'Se pidió pantalla', 'technician': 'Luis'}, format='json')
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data['events'][-1]['kind'], 'note')
        self.assertEqual(response.data['events'][-1]['technician'], 'Luis')

        response = self.client.post(url, {'status': 'Esperando Repuesto', 'note': 'Llega el lunes'}, format='json')
        self.assertEqual(response.data['status'], 'Esperando Repuesto')
        self.assertEqual(response.data['events'][-1]['kind'], 'status')
        self.assertEqual(response.data['events'][-1]['note'], 'Llega el lunes')

    def test_empty_note_is_rejected(self):
        order = post_order(self.client)
        response = self.client.post(f"/api/orders/{order['id']}/events/", {'note': '  '}, format='json')
        self.assertEqual(response.status_code, 400)

    def test_only_notes_can_be_deleted(self):
        order = post_order(self.client)
        base = f"/api/orders/{order['id']}/events/"
        status_event = order['events'][0]['id']
        self.assertEqual(self.client.delete(f'{base}{status_event}/').status_code, 400)

        note = self.client.post(base, {'note': 'Interna'}, format='json').data['events'][-1]['id']
        response = self.client.delete(f'{base}{note}/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data['events']), 1)

    def test_public_tracking_hides_private_data(self):
        order = post_order(self.client, advance='40000')
        base = f"/api/orders/{order['id']}/events/"
        self.client.post(base, {'note': 'Visible para el cliente'}, format='json')
        self.client.post(base, {'note': 'Cliente difícil', 'is_public': False}, format='json')

        response = self.client.get(f"/api/track/{order['tracking_code'].lower()}/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['display_id'], order['display_id'])
        self.assertEqual(response.data['client_first_name'], 'Ana')
        self.assertEqual(Decimal(response.data['balance']), Decimal('60000'))
        notes = [e['note'] for e in response.data['events']]
        self.assertIn('Visible para el cliente', notes)
        self.assertNotIn('Cliente difícil', notes)
        body = json.dumps(response.data, default=str)
        for secret in ('IMEI-SECRETO', '1234', '3001234567', 'Ruiz'):
            self.assertNotIn(secret, body)

    def test_unknown_tracking_code_is_404(self):
        self.assertEqual(self.client.get('/api/track/NOEXISTE/').status_code, 404)

    def test_backup_roundtrip_keeps_tracking(self):
        order = post_order(self.client)
        self.client.post(f"/api/orders/{order['id']}/events/", {'note': 'Nota', 'is_public': False}, format='json')
        backup = json.loads(self.client.get('/api/backup/export/').content)

        upload = SimpleUploadedFile('b.json', json.dumps(backup).encode(), content_type='application/json')
        self.assertEqual(self.client.post('/api/backup/import/', {'file': upload}, format='multipart').status_code, 200)

        restored = ServiceOrder.objects.get()
        self.assertEqual(restored.tracking_code, order['tracking_code'])
        self.assertEqual([(e.kind, e.is_public) for e in restored.events.all()], [('status', True), ('note', False)])

    def test_restore_old_backup_creates_initial_event(self):
        payload = {'orders': [{'id': 1, 'client_name': 'Ana', 'client_phone': '300', 'status': 'Listo'}]}
        upload = SimpleUploadedFile('b.json', json.dumps(payload).encode(), content_type='application/json')
        self.client.post('/api/backup/import/', {'file': upload}, format='multipart')
        order = ServiceOrder.objects.get()
        self.assertTrue(order.tracking_code)
        self.assertEqual(list(order.events.values_list('status', flat=True)), ['Listo'])


class InvoiceTests(APITestCase):
    def paid_order(self, with_tax=False, **kwargs):
        """Orden pagada en su totalidad: la única que se puede facturar. with_tax: con IVA
        del 19% sumado a la orden y también pagado."""
        order = post_order(self.client, **kwargs)
        if with_tax:
            order = self.client.post(f"/api/orders/{order['id']}/tax/", {'tax_rate': '19'}, format='json').data
        balance = Decimal(order['balance'])
        if balance > 0:
            order = self.client.post(f"/api/orders/{order['id']}/payments/", {
                'amount': str(balance), 'method': 'Efectivo',
            }, format='json').data
        return order

    def test_order_with_balance_cannot_be_invoiced(self):
        order = post_order(self.client, advance='0')
        response = self.emit(order['id'])
        self.assertEqual(response.status_code, 400)
        self.assertIn('saldo pendiente de $100.000', str(response.data))

        order = post_order(self.client, phone='3009998877', advance='40000')
        response = self.emit(order['id'])
        self.assertEqual(response.status_code, 400)
        self.assertIn('saldo pendiente de $60.000', str(response.data))
        self.assertEqual(Invoice.objects.count(), 0)

    def test_paying_the_balance_allows_invoice(self):
        order = post_order(self.client, advance='40000')
        self.assertEqual(self.emit(order['id']).status_code, 400)
        self.client.post(f"/api/orders/{order['id']}/payments/", {'amount': '60000', 'method': 'Efectivo'}, format='json')
        self.assertEqual(self.emit(order['id']).status_code, 201)

    def emit(self, order_id, tax_rate='0', items=None, **extra):
        items = items or [
            {'description': 'Pantalla', 'quantity': 1, 'unit_price': '80000'},
            {'description': 'Mano de obra', 'quantity': 2, 'unit_price': '10000'},
        ]
        return self.client.post('/api/invoices/', {
            'order_id': order_id, 'tax_rate': tax_rate, 'items': items, **extra,
        }, format='json')

    def test_client_with_debt_in_another_order_cannot_be_invoiced(self):
        owing = post_order(self.client, phone='3001112222', advance='40000')  # debe $60.000
        paid = self.paid_order(phone='3001112222')
        response = self.emit(paid['id'])
        self.assertEqual(response.status_code, 400)
        self.assertIn(f"la orden #{owing['display_id']} ($60.000)", str(response.data))
        self.assertIn('al día', str(response.data))

        # Otro cliente no se ve afectado.
        other = self.paid_order(phone='3009990000')
        self.assertEqual(self.emit(other['id']).status_code, 201)

        # Al pagar la deuda ya se puede facturar.
        self.client.post(f"/api/orders/{owing['id']}/payments/", {'amount': '60000', 'method': 'Efectivo'}, format='json')
        self.assertEqual(self.emit(paid['id']).status_code, 201)

    def test_emit_invoice_without_tax(self):
        order = self.paid_order(advance='30000')
        response = self.emit(order['id'])
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data['number'], 1)
        self.assertEqual(response.data['display_number'], 'FV-0001')
        self.assertEqual(Decimal(response.data['subtotal']), Decimal('100000'))
        self.assertEqual(Decimal(response.data['tax_amount']), Decimal('0'))
        self.assertEqual(Decimal(response.data['total']), Decimal('100000'))
        self.assertEqual(Decimal(response.data['order_balance']), Decimal('0'))
        self.assertEqual(Decimal(response.data['order_amount_paid']), Decimal('100000'))

        order = self.client.get(f"/api/orders/{order['id']}/").data
        self.assertEqual(order['invoice']['display_number'], 'FV-0001')

    def test_emit_invoice_with_iva(self):
        order = self.paid_order(with_tax=True)
        response = self.emit(order['id'], tax_rate='19')
        self.assertEqual(response.status_code, 201)
        self.assertEqual(Decimal(response.data['subtotal']), Decimal('100000'))
        self.assertEqual(Decimal(response.data['tax_amount']), Decimal('19000'))
        self.assertEqual(Decimal(response.data['total']), Decimal('119000'))
        # Lo facturado coincide con lo pagado: sin saldo y sin diferencia.
        self.assertEqual(Decimal(response.data['order_amount_paid']), Decimal('119000'))
        self.assertEqual(Decimal(response.data['order_balance']), Decimal('0'))

    def test_iva_cannot_be_invoiced_on_an_order_paid_without_iva(self):
        # El caso de FV-0001: orden de $100.000 pagada, factura con IVA de $119.000.
        order = self.paid_order()
        response = self.emit(order['id'], tax_rate='19')
        self.assertEqual(response.status_code, 400)
        self.assertIn('no tiene IVA', str(response.data))
        self.assertEqual(Invoice.objects.count(), 0)

    def test_adding_iva_raises_the_balance_until_it_is_paid(self):
        order = self.paid_order()
        order = self.client.post(f"/api/orders/{order['id']}/tax/", {'tax_rate': '19'}, format='json').data
        self.assertEqual(Decimal(order['tax_amount']), Decimal('19000'))
        self.assertEqual(Decimal(order['total_due']), Decimal('119000'))
        self.assertEqual(Decimal(order['balance']), Decimal('19000'))
        self.assertIn('saldo pendiente de $19.000', str(self.emit(order['id'], tax_rate='19').data))

        self.client.post(f"/api/orders/{order['id']}/payments/", {'amount': '19000', 'method': 'Efectivo'}, format='json')
        self.assertEqual(self.emit(order['id'], tax_rate='19').status_code, 201)

    def test_order_with_iva_needs_an_invoice_with_iva(self):
        order = self.paid_order(with_tax=True)
        response = self.emit(order['id'], tax_rate='0')
        self.assertEqual(response.status_code, 400)
        self.assertIn('mismo IVA', str(response.data))

    def test_invoice_cannot_exceed_what_was_paid(self):
        order = self.paid_order()
        response = self.emit(order['id'], items=[{'description': 'Pantalla', 'quantity': 1, 'unit_price': '150000'}])
        self.assertEqual(response.status_code, 400)
        self.assertIn('supera lo pagado', str(response.data))

    def test_iva_rules(self):
        order = self.paid_order(with_tax=True)
        url = f"/api/orders/{order['id']}/tax/"
        self.assertEqual(self.client.post(url, {'tax_rate': '16'}, format='json').status_code, 400)
        # Ya pagó $119.000: quitar el IVA dejaría un pago sobrante.
        response = self.client.post(url, {'tax_rate': '0'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('pago sobrante', str(response.data))
        # Con factura vigente el IVA no se cambia.
        self.emit(order['id'], tax_rate='19')
        response = self.client.post(url, {'tax_rate': '0'}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('Anúlala', str(response.data))
        # El IVA no se cambia por PATCH (se saltaría las validaciones).
        self.client.patch(f"/api/orders/{order['id']}/", {'tax_rate': '0'}, format='json')
        self.assertEqual(ServiceOrder.objects.get(pk=order['id']).tax_rate, Decimal('19'))

    def test_stats_and_csv_include_iva(self):
        self.paid_order(with_tax=True)
        stats = self.client.get('/api/stats/').data
        self.assertEqual(Decimal(str(stats['total_billed'])), Decimal('119000'))
        csv_text = self.client.get('/api/export/csv/').content.decode('utf-8')
        self.assertIn('Total con IVA', csv_text)
        self.assertIn('119000', csv_text)

    def test_rejects_other_tax_rates_and_bad_items(self):
        order = self.paid_order()
        self.assertEqual(self.emit(order['id'], tax_rate='5').status_code, 400)
        self.assertEqual(self.emit(order['id'], items=[{'description': '', 'unit_price': '1'}]).status_code, 400)
        self.assertEqual(self.emit(order['id'], items=[{'description': 'X', 'unit_price': '-1'}]).status_code, 400)
        self.assertEqual(self.emit(order['id'], items=[{'description': 'X', 'quantity': 0}]).status_code, 400)
        self.assertEqual(self.client.post('/api/invoices/', {
            'order_id': order['id'], 'tax_rate': '0', 'items': [],
        }, format='json').status_code, 400)
        self.assertEqual(self.emit(9999).status_code, 400)
        self.assertEqual(Invoice.objects.count(), 0)

    def test_one_active_invoice_per_order_and_annul(self):
        order = self.paid_order()
        first = self.emit(order['id']).data
        self.assertEqual(self.emit(order['id']).status_code, 400)

        response = self.client.post(f"/api/invoices/{first['id']}/annul/")
        self.assertEqual(response.data['status'], 'Anulada')
        self.assertEqual(self.client.post(f"/api/invoices/{first['id']}/annul/").status_code, 400)

        second = self.emit(order['id'])
        self.assertEqual(second.status_code, 201)
        self.assertEqual(second.data['number'], 2)

    def test_numbering_is_consecutive_across_orders(self):
        a = self.paid_order(phone='3000000001')
        b = self.paid_order(phone='3000000002')
        self.assertEqual(self.emit(a['id']).data['number'], 1)
        self.assertEqual(self.emit(b['id']).data['number'], 2)

    def test_invoice_cannot_be_deleted_or_edited(self):
        order = self.paid_order()
        invoice = self.emit(order['id']).data
        self.assertEqual(self.client.delete(f"/api/invoices/{invoice['id']}/").status_code, 405)
        self.assertEqual(self.client.patch(f"/api/invoices/{invoice['id']}/", {'total': '1'}, format='json').status_code, 405)

    def test_invoice_copies_client_contact_from_directory(self):
        order = self.paid_order(document='1018')
        Client.objects.filter(document='1018').update(email='ana@example.com', address='Calle 1')
        invoice = self.emit(order['id']).data
        self.assertEqual(invoice['client_email'], 'ana@example.com')
        self.assertEqual(invoice['client_address'], 'Calle 1')

    def test_deleting_order_keeps_invoice(self):
        order = self.paid_order()
        invoice = self.emit(order['id']).data
        self.client.delete(f"/api/orders/{order['id']}/")
        response = self.client.get(f"/api/invoices/{invoice['id']}/")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.data['order_id'])
        self.assertIsNone(response.data['order_balance'])

    def test_backup_roundtrip_keeps_invoices(self):
        order = self.paid_order(with_tax=True)
        first = self.emit(order['id'], tax_rate='19').data
        self.client.post(f"/api/invoices/{first['id']}/annul/")
        self.emit(order['id'], tax_rate='19')
        backup = json.loads(self.client.get('/api/backup/export/').content)

        upload = SimpleUploadedFile('b.json', json.dumps(backup).encode(), content_type='application/json')
        self.client.post('/api/backup/import/', {'file': upload}, format='multipart')

        restored = ServiceOrder.objects.get()
        self.assertEqual(
            list(Invoice.objects.order_by('number').values_list('number', 'status', 'order_id')),
            [(1, 'Anulada', restored.id), (2, 'Emitida', restored.id)],
        )
        self.assertEqual(Invoice.objects.get(number=1).items.count(), 2)
        self.assertEqual(Invoice.objects.get(number=1).total, Decimal('119000'))
        self.assertEqual(restored.tax_rate, Decimal('19'))
        self.assertEqual(restored.balance, Decimal('0'))


class ClientHistoryTests(APITestCase):
    def test_history_lists_only_the_clients_orders_newest_first(self):
        first = post_order(self.client, phone='3001110000', document='1018')
        second = post_order(self.client, phone='3001110000', document='1018')
        post_order(self.client, phone='3009990000')  # otro cliente
        client = Client.objects.get(document='1018')

        response = self.client.get(f'/api/clients/{client.id}/orders/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual([o['id'] for o in response.data], [second['id'], first['id']])
        # Trae lo que necesita la pantalla: pagos, seguimiento y factura.
        self.assertIn('events', response.data[0])
        self.assertIn('payments', response.data[0])
        self.assertIn('invoice', response.data[0])

    def test_matches_by_phone_when_order_has_no_document(self):
        client = Client.objects.create(name='Ana', document='N/A', phone='3002223344')
        post_order(self.client, phone='3002223344')
        response = self.client.get(f'/api/clients/{client.id}/orders/')
        self.assertEqual(len(response.data), 1)

    def test_client_without_orders_has_empty_history(self):
        client = Client.objects.create(name='Sin órdenes', document='N/A', phone='3000000000')
        self.assertEqual(self.client.get(f'/api/clients/{client.id}/orders/').data, [])
        data = self.client.get(f'/api/clients/{client.id}/').data
        self.assertEqual(data['orders_in_shop'], 0)
        self.assertIsNone(data['last_order_at'])

    def test_directory_shows_orders_in_shop_and_last_order(self):
        a = post_order(self.client, phone='3005556677')
        b = post_order(self.client, phone='3005556677')
        self.client.patch(f"/api/orders/{a['id']}/", {'status': 'Entregado'}, format='json')
        client = Client.objects.get(phone='3005556677')
        data = self.client.get(f'/api/clients/{client.id}/').data
        self.assertEqual(data['orders_count'], 2)
        self.assertEqual(data['orders_in_shop'], 1)
        self.assertEqual(data['last_order_at'], b['created_at'])

    def test_unknown_client_is_404(self):
        self.assertEqual(self.client.get('/api/clients/999/orders/').status_code, 404)


class FrontendCacheTests(APITestCase):
    def test_frontend_files_are_revalidated(self):
        for url in ('/', '/js/app.js', '/seguimiento.html'):
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200, url)
            self.assertEqual(response['Cache-Control'], 'no-cache', url)


class ClientLinkTests(APITestCase):
    """El historial va por el enlace orden → cliente, no por documento/teléfono."""

    def history_ids(self, client_id):
        return [o['id'] for o in self.client.get(f'/api/clients/{client_id}/orders/').data]

    def test_order_is_linked_to_its_client(self):
        order = post_order(self.client, phone='3001230000', document='77')
        client = Client.objects.get(document='77')
        self.assertEqual(order['client_id'], client.id)

    def test_editing_phone_and_document_keeps_history(self):
        order = post_order(self.client, phone='412355123a')
        client = Client.objects.get(phone='412355123a')
        response = self.client.patch(f'/api/clients/{client.id}/', {
            'name': 'Jona Fhasd', 'phone': '3112231697', 'document': '1020304050',
        }, format='json')
        self.assertEqual(response.status_code, 200)

        self.assertEqual(self.history_ids(client.id), [order['id']])
        data = self.client.get(f'/api/clients/{client.id}/').data
        self.assertEqual(data['orders_count'], 1)
        self.assertEqual(Decimal(data['pending_balance']), Decimal('100000'))
        # La orden conserva los datos con los que se hizo (los del comprobante).
        self.assertEqual(ServiceOrder.objects.get(pk=order['id']).client_phone, '412355123a')

    def test_new_order_with_new_phone_joins_same_history(self):
        first = post_order(self.client, phone='3000000001')
        client = Client.objects.get(phone='3000000001')
        self.client.patch(f'/api/clients/{client.id}/', {'phone': '3000000002'}, format='json')
        second = post_order(self.client, phone='3000000002')
        self.assertEqual(self.history_ids(client.id), [second['id'], first['id']])
        self.assertEqual(Client.objects.count(), 1)

    def test_deleting_client_unlinks_and_recreating_relinks(self):
        order = post_order(self.client, phone='3004445566')
        client = Client.objects.get(phone='3004445566')
        self.client.delete(f'/api/clients/{client.id}/')
        self.assertIsNone(ServiceOrder.objects.get(pk=order['id']).client_id)

        response = self.client.post('/api/clients/', {'name': 'Ana', 'phone': '3004445566'}, format='json')
        self.assertEqual(self.history_ids(response.data['id']), [order['id']])

    def test_backup_roundtrip_keeps_link_after_edit(self):
        order = post_order(self.client, phone='3007778899')
        client = Client.objects.get(phone='3007778899')
        self.client.patch(f'/api/clients/{client.id}/', {'phone': '3110000000'}, format='json')
        backup = json.loads(self.client.get('/api/backup/export/').content)

        upload = SimpleUploadedFile('b.json', json.dumps(backup).encode(), content_type='application/json')
        self.client.post('/api/backup/import/', {'file': upload}, format='multipart')

        restored_client = Client.objects.get()
        self.assertEqual(restored_client.phone, '3110000000')
        self.assertEqual(list(restored_client.orders.values_list('client_phone', flat=True)), ['3007778899'])
        self.assertNotEqual(order['id'], None)

    def test_old_backup_links_by_document_or_phone(self):
        payload = {
            'clients': [{'id': 9, 'name': 'Ana', 'document': 'N/A', 'phone': '300'}],
            'orders': [{'id': 1, 'client_name': 'Ana', 'client_phone': '300'}],
        }
        upload = SimpleUploadedFile('b.json', json.dumps(payload).encode(), content_type='application/json')
        self.client.post('/api/backup/import/', {'file': upload}, format='multipart')
        self.assertEqual(ServiceOrder.objects.get().client, Client.objects.get())


class SchemaRepairTests(TransactionTestCase):
    """La puesta al día al arrancar crea lo que le falte a una base de datos vieja.
    TransactionTestCase: SQLite no permite cambiar la estructura dentro de la transacción
    que envuelve cada prueba de TestCase."""

    def test_recreates_missing_column_and_keeps_data(self):
        from django.db import connection

        from .schema import repair_missing_schema

        client = Client.objects.create(name='Ana', phone='3001112233', notes='VIP')
        field = Client._meta.get_field('notes')
        with connection.schema_editor() as editor:
            editor.remove_field(Client, field)

        done, failed = repair_missing_schema()

        self.assertIn('columna creada: core_client.notes', done)
        self.assertEqual(failed, [])
        client.refresh_from_db()
        self.assertEqual(client.name, 'Ana')
        self.assertEqual(client.notes, '')

    def test_recreates_missing_table(self):
        from django.db import connection

        from .models import InvoiceItem
        from .schema import repair_missing_schema

        with connection.schema_editor() as editor:
            editor.delete_model(InvoiceItem)

        done, _ = repair_missing_schema()

        self.assertIn('tabla creada: core_invoiceitem', done)
        self.assertEqual(InvoiceItem.objects.count(), 0)

    def test_complete_database_needs_no_changes(self):
        from .schema import pending_migrations, repair_missing_schema

        self.assertEqual(pending_migrations(), [])
        self.assertEqual(repair_missing_schema(), ([], []))


class AdminPanelTests(APITestCase):
    """El panel /admin/ (Jazzmin) carga, tiene sus estilos y deja anular facturas."""

    def setUp(self):
        from django.contrib.auth.models import User
        self.admin_user = User.objects.create_superuser('admin', 'admin@example.com', 'clave-segura-123')
        self.client.force_login(self.admin_user)
        self.order = ServiceOrder.objects.create(client_name='Ana', client_phone='3001234567', cost_total=100000)
        Payment.objects.create(order=self.order, amount=100000)
        self.invoice = Invoice.objects.create(number=1, order=self.order, client_name='Ana', total=100000)

    def test_admin_pages_load(self):
        urls = ['/admin/']
        for model in ('client', 'serviceorder', 'payment', 'orderevent', 'device', 'quote', 'invoice'):
            urls += [f'/admin/core/{model}/']
        urls += [
            f'/admin/core/serviceorder/{self.order.id}/change/',
            f'/admin/core/invoice/{self.invoice.id}/change/',
            '/admin/core/serviceorder/add/',
            '/admin/core/client/add/',
        ]
        for url in urls:
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200, url)

    def test_login_page_loads(self):
        self.client.logout()
        response = self.client.get('/admin/login/')
        self.assertContains(response, 'Panel de administración del taller')

    def test_admin_uses_jazzmin_and_spanish(self):
        response = self.client.get('/admin/')
        self.assertContains(response, 'jazzmin')
        self.assertContains(response, 'Órdenes de servicio')

    def test_static_files_are_served(self):
        # Con Waitress no hay runserver que sirva /static/: lo hace urls.py.
        for url in ('/static/core/img/logo.svg', '/static/admin/css/base.css'):
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200, url)

    def test_invoices_are_read_only_but_can_be_annulled(self):
        self.assertEqual(self.client.get('/admin/core/invoice/add/').status_code, 403)
        response = self.client.post('/admin/core/invoice/', {
            'action': 'annul_selected', '_selected_action': [self.invoice.id],
        }, follow=True)
        self.assertEqual(response.status_code, 200)
        self.invoice.refresh_from_db()
        self.assertEqual(self.invoice.status, 'Anulada')
        self.assertIsNotNone(self.invoice.annulled_at)

        # Anularla de nuevo avisa en vez de fallar.
        response = self.client.post('/admin/core/invoice/', {
            'action': 'annul_selected', '_selected_action': [self.invoice.id],
        }, follow=True)
        self.assertContains(response, 'ya está anulada')

    def test_deleting_order_from_admin_resets_its_quote(self):
        quote = Quote.objects.create(client_name='Ana', client_phone='3001234567', order=self.order, approved_at=timezone.now())
        response = self.client.post('/admin/core/serviceorder/', {
            'action': 'delete_selected', '_selected_action': [self.order.id], 'post': 'yes',
        }, follow=True)
        self.assertEqual(response.status_code, 200)
        self.assertFalse(ServiceOrder.objects.filter(id=self.order.id).exists())
        quote.refresh_from_db()
        self.assertIsNone(quote.order)
        self.assertIsNone(quote.approved_at)
