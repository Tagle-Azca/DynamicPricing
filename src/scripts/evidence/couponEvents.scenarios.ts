import { randomUUID } from 'node:crypto';
import { Harness, dig } from './harness';
import { loginAs, run } from './admin.helpers';
import { Coupon } from '../../models/coupon.model';
import { PricingAudit } from '../../models/pricingAudit.model';

const CALCULATE = '/api/v1/pricing/calculate';
const A = '/api/v1/admin';

export async function runCouponEventScenarios(h: Harness): Promise<void> {
  const customer = await loginAs(h, 'evidence.events@example.com', 'customer');
  const admin = await loginAs(h, 'evidence.verifier@example.com', 'admin');
  await Coupon.create({
    code: 'EVENTS10',
    discountType: 'percentage',
    value: 10,
    maxUses: 10,
    remainingUses: 10,
    minSubtotal: 0,
    currency: 'USD',
    expiresAt: new Date(Date.now() + 86_400_000),
    isActive: true,
    perUserLimit: 1,
  });
  const quoteBody = {
    cartId: 'cart-events-1',
    items: [{ sku: 'SKU-KEYBOARD', quantity: 2 }],
    context: { currency: 'USD' },
    delivery: 'standard',
    couponCode: 'EVENTS10',
  };
  const quote = await h.http('POST', CALCULATE, quoteBody, customer.token);
  const auditId = String(dig(quote.body, 'data', 'auditId'));
  const reservationId = String(dig(quote.body, 'data', 'coupon', 'reservationId'));
  await h.http(
    'DELETE',
    `/api/v1/coupons/reservations/${reservationId}`,
    undefined,
    customer.token,
  );
  await run(h, {
    name: 'Admin audit shows ordered coupon events (RESERVED then RELEASED)',
    method: 'GET',
    path: `${A}/audits/${auditId}`,
    token: admin.token,
    status: 200,
    expected: '200 with couponEvents [RESERVED, RELEASED] and checksumValid true',
    verify: (b) => {
      const events = dig(b, 'data', 'couponEvents');
      return (
        dig(b, 'data', 'checksumValid') === true &&
        Array.isArray(events) &&
        events.map((e: Record<string, unknown>) => e.type).join() === 'RESERVED,RELEASED'
      );
    },
  });
  const source = await PricingAudit.findOne({ auditId }).select('-_id').lean();
  const corrupted = randomUUID();
  await PricingAudit.collection.insertOne({ ...source, auditId: corrupted, checksum: 'bad' });
  const unknown = randomUUID();
  await run(h, {
    name: 'Bulk verify by ids reports a corrupted checksum and a missing id',
    method: 'POST',
    path: `${A}/audits/verify`,
    body: { auditIds: [auditId, corrupted, unknown] },
    token: admin.token,
    status: 200,
    expected: '200 with checked 2, valid 1, invalid [corrupted], missing [unknown]',
    verify: (b) =>
      dig(b, 'data', 'checked') === 2 &&
      dig(b, 'data', 'valid') === 1 &&
      JSON.stringify(dig(b, 'data', 'invalid')) === JSON.stringify([corrupted]) &&
      JSON.stringify(dig(b, 'data', 'missing')) === JSON.stringify([unknown]),
  });
  await run(h, {
    name: 'Bulk verify rejects ids together with a date range',
    method: 'POST',
    path: `${A}/audits/verify`,
    body: { auditIds: [auditId], from: '2020-01-01' },
    token: admin.token,
    status: 400,
    expected: '400 VALIDATION_ERROR',
    verify: (b) => dig(b, 'error', 'code') === 'VALIDATION_ERROR',
  });
}
