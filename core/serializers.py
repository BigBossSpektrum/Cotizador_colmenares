from rest_framework import serializers

from .models import Client, Device, DevicePhoto, Quote, QuoteItem, ServiceOrder


class ClientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Client
        fields = ['id', 'name', 'document', 'phone', 'created_at', 'updated_at']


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


class OrderSerializer(serializers.ModelSerializer):
    devices = DeviceSerializer(many=True, read_only=True)
    display_id = serializers.ReadOnlyField()
    balance = serializers.ReadOnlyField()

    class Meta:
        model = ServiceOrder
        fields = [
            'id', 'display_id', 'client_name', 'client_document', 'client_phone',
            'created_at', 'cost_total', 'cost_advance', 'balance', 'status',
            'signature', 'devices',
        ]
        read_only_fields = ['id', 'created_at']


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

    class Meta:
        model = Quote
        fields = [
            'id', 'display_id', 'client_name', 'client_document', 'client_phone',
            'created_at', 'validity_days', 'delivery_time', 'notes', 'total_amount', 'items',
        ]
        read_only_fields = ['id', 'created_at', 'total_amount']
