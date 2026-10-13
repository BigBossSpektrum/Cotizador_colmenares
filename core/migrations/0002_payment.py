import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


def advances_to_payments(apps, schema_editor):
    """Convierte el abono guardado en cada orden en su primer Payment, con la fecha de la orden."""
    ServiceOrder = apps.get_model('core', 'ServiceOrder')
    Payment = apps.get_model('core', 'Payment')
    Payment.objects.bulk_create([
        Payment(
            order=order,
            amount=order.cost_advance,
            method='Transferencia / Bre-B',
            note='Abono inicial',
            created_at=order.created_at,
        )
        for order in ServiceOrder.objects.filter(cost_advance__gt=0)
    ])


def payments_to_advances(apps, schema_editor):
    ServiceOrder = apps.get_model('core', 'ServiceOrder')
    for order in ServiceOrder.objects.prefetch_related('payments'):
        order.cost_advance = sum(p.amount for p in order.payments.all())
        order.save(update_fields=['cost_advance'])


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0001_initial'),
    ]

    operations = [
        migrations.CreateModel(
            name='Payment',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('amount', models.DecimalField(decimal_places=2, max_digits=12)),
                ('method', models.CharField(choices=[('Efectivo', 'Efectivo'), ('Transferencia / Bre-B', 'Transferencia / Bre-B'), ('Tarjeta', 'Tarjeta'), ('Otro', 'Otro')], default='Efectivo', max_length=30)),
                ('note', models.CharField(blank=True, default='', max_length=255)),
                ('created_at', models.DateTimeField(default=django.utils.timezone.now)),
                ('order', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='payments', to='core.serviceorder')),
            ],
            options={
                'ordering': ['created_at', 'id'],
            },
        ),
        migrations.RunPython(advances_to_payments, payments_to_advances),
        migrations.RemoveField(
            model_name='serviceorder',
            name='cost_advance',
        ),
    ]
