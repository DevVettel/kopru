import { describe, expect, it } from 'vitest';
import { mapEventDescription, mapStatusCode, resolveShipmentStatus } from '../src/status-map.js';

describe('mapStatusCode', () => {
  it.each([
    ['1', 'picked_up'],
    ['2', 'in_transit'],
    ['3', 'in_transit'],
    ['4', 'out_for_delivery'],
    ['5', 'in_transit'],
    [' 6 ', 'delivered'],
    ['7', 'in_transit'],
    ['99', 'unknown'],
    [undefined, 'unknown'],
  ])('maps %s to %s', (code, status) => {
    expect(mapStatusCode(code)).toBe(status);
  });
});

describe('mapEventDescription', () => {
  it.each([
    ['Kargo Teslim Alındı', 'picked_up'],
    ['Şube Kabul', 'picked_up'],
    ['Transfer Merkezinden Çıktı', 'in_transit'],
    ['Yola Çıktı', 'in_transit'],
    ['Teslimat Şubeye Ulaştı', 'in_transit'],
    ['Adres Yönlendirildi', 'in_transit'],
    ['Dağıtıma Çıkarıldı', 'out_for_delivery'],
    ['teslim edildi', 'delivered'],
    ['Teslim Edilemedi - Alıcı Adreste Yok', 'delivery_failed'],
    ['Göndericiye İade Edildi', 'returned'],
    ['Bilinmeyen İşlem', 'unknown'],
  ])('maps "%s" to %s', (description, status) => {
    expect(mapEventDescription(description)).toBe(status);
  });
});

describe('resolveShipmentStatus', () => {
  it('refines in-progress statuses with the last event', () => {
    expect(resolveShipmentStatus('in_transit', 'out_for_delivery')).toBe('out_for_delivery');
    expect(resolveShipmentStatus('in_transit', 'returned')).toBe('returned');
    expect(resolveShipmentStatus('picked_up', 'delivery_failed')).toBe('delivery_failed');
    expect(resolveShipmentStatus('in_transit', 'picked_up')).toBe('in_transit');
    expect(resolveShipmentStatus('out_for_delivery', 'delivery_failed')).toBe('delivery_failed');
    expect(resolveShipmentStatus('out_for_delivery', 'in_transit')).toBe('out_for_delivery');
  });

  it('falls back to the last event when the status code is unknown', () => {
    expect(resolveShipmentStatus('unknown', 'in_transit')).toBe('in_transit');
    expect(resolveShipmentStatus('unknown', undefined)).toBe('unknown');
  });

  it('keeps final statuses', () => {
    expect(resolveShipmentStatus('delivered', 'returned')).toBe('delivered');
  });
});
