import json
from datetime import timedelta
from decimal import Decimal

from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Client, Payment, Quote, ServiceOrder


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
