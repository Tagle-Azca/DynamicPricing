import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildApp, closeDatabase, openDatabase } from './helpers/app';
import { bearer, createTestUser } from './helpers/users';
import type { TestUser } from './helpers/users';
import { seedPricingData } from './helpers/fixtures';
import { createCoupon } from './helpers/coupons';
import { calculate } from './helpers/pricing';
import { ADDRESS, bigCart, orderBody, postOrder } from './helpers/orders';
import { TaxRate } from '../src/models/taxRate.model';
import { Order } from '../src/models/order.model';
import { PricingAudit } from '../src/models/pricingAudit.model';
import { taxAmount } from '../src/services/tax.service';
import { checksumSnapshot, computeChecksum } from '../src/services/audit.checksum';
import { isChecksumValid } from '../src/services/audit.query.service';
import type { AuditSnapshot } from '../src/dtos/audit.dto';

let app: Express;
let alice: TestUser;
let admin: TestUser;
let seq = 0;
const A = '/api/v1/admin';
const MX = { currency: 'USD', region: 'MX' };

function quote(extra: Record<string, unknown> = {}): request.Test {
  seq += 1;
  return calculate(app, alice, `tax-${seq}`, { ...bigCart, delivery: 'standard', ...extra });
}

beforeAll(async () => {
  await openDatabase('test_tax');
  await seedPricingData();
  app = buildApp();
  alice = await createTestUser(app, 'customer', 'alice');
  admin = await createTestUser(app, 'admin', 'root');
  await TaxRate.create({ region: 'MX', rateBps: 1600, name: 'IVA' });
  await TaxRate.create({ region: 'BR', rateBps: 0, name: 'Zero' });
  await TaxRate.create({ region: 'CL', rateBps: 1900, name: 'IVA', isActive: false });
});
afterAll(closeDatabase);

describe('tax in the quote [DoD-1]', () => {
  it('rounds half up to integer cents', () => {
    expect(taxAmount(1005, 1000)).toBe(101);
    expect(taxAmount(1004, 1000)).toBe(100);
    expect(taxAmount(999, 1600)).toBe(160);
    expect(Number.isInteger(taxAmount(12345, 333))).toBe(true);
  });

  it('adds tax and includes it in grandTotal for a taxed region', async () => {
    const res = await quote({ context: MX });
    expect(res.status).toBe(200);
    const q = res.body.data;
    expect(q.tax).toEqual({
      region: 'MX',
      name: 'IVA',
      rateBps: 1600,
      base: q.finalTotal,
      amount: Math.round((q.finalTotal * 1600) / 10000),
    });
    expect(q.grandTotal).toBe(q.finalTotal + q.tax.amount + q.shipping.amount);
  });

  it('taxes the amount after campaigns and excludes shipping', async () => {
    const res = await quote({ context: MX, delivery: 'express' });
    const q = res.body.data;
    expect(q.shipping.amount).toBeGreaterThan(0);
    expect(q.tax.base).toBe(q.finalTotal);
    expect(q.grandTotal).toBe(q.finalTotal + q.tax.amount + q.shipping.amount);
  });

  it('leaves quotes untouched with no region, no rate, zero rate or inactive rate', async () => {
    const plain = (await quote()).body.data;
    expect(plain.tax).toBeUndefined();
    expect(plain.grandTotal).toBe(plain.finalTotal + plain.shipping.amount);
    for (const region of ['ZZ', 'BR', 'CL']) {
      const q = (await quote({ context: { currency: 'USD', region } })).body.data;
      expect(q.tax).toBeUndefined();
      expect(q.grandTotal).toBe(q.finalTotal + q.shipping.amount);
    }
  });
});

describe('tax with a coupon [DoD-1]', () => {
  it('uses the post-coupon total as the base, in the quote and the audit', async () => {
    await createCoupon('TAX10', { maxUses: 5 });
    const q = (await quote({ context: MX, couponCode: 'TAX10' })).body.data;
    expect(q.coupon.discountAmount).toBeGreaterThan(0);
    expect(q.finalTotal).toBe(q.total - q.coupon.discountAmount);
    expect(q.tax.base).toBe(q.finalTotal);
    expect(q.tax.amount).toBe(Math.round((q.finalTotal * 1600) / 10000));
    const doc = await PricingAudit.findOne({ auditId: q.auditId }).lean();
    expect(doc?.tax).toEqual(q.tax);
  });
});

describe('tax in the audit [DoD-2]', () => {
  it('stores tax and verifies; tampering with tax fails', async () => {
    const q = (await quote({ context: MX })).body.data;
    const doc = await PricingAudit.findOne({ auditId: q.auditId })
      .select('-_id')
      .lean<AuditSnapshot>();
    expect(doc?.tax).toEqual(q.tax);
    expect(doc && isChecksumValid(doc)).toBe(true);
    const tampered = { ...doc, tax: { ...q.tax, amount: 1 } } as AuditSnapshot;
    expect(isChecksumValid(tampered)).toBe(false);
  });

  it('verifies an old-style audit that has no tax field', async () => {
    const q = (await quote()).body.data;
    const doc = await PricingAudit.findOne({ auditId: q.auditId })
      .select('-_id')
      .lean<AuditSnapshot>();
    expect(doc && 'tax' in doc).toBe(false);
    expect(doc && isChecksumValid(doc)).toBe(true);
    const parts = { ...doc } as AuditSnapshot;
    expect(computeChecksum(checksumSnapshot(parts))).toBe(parts.checksum);
  });
});

describe('tax in orders [DoD-3]', () => {
  const mxAddress = { ...ADDRESS, region: 'MX' };

  it('honours the audited tax and stores region, tax and grandTotal', async () => {
    const q = (await quote({ context: MX })).body.data;
    const res = await postOrder(app, alice, orderBody(q.auditId, { address: mxAddress }));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ region: 'MX', tax: q.tax, grandTotal: q.grandTotal });
    const stored = await Order.findOne({ auditId: q.auditId }).lean();
    expect(stored?.tax).toEqual(q.tax);
  });

  it('returns PRICE_CHANGED when the rate changes or is removed', async () => {
    const q = (await quote({ context: MX })).body.data;
    await TaxRate.updateOne({ region: 'MX' }, { $set: { rateBps: 1700 } });
    const changed = await postOrder(app, alice, orderBody(q.auditId, { address: mxAddress }));
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe('PRICE_CHANGED');
    await TaxRate.updateOne({ region: 'MX' }, { $set: { isActive: false } });
    const removed = await postOrder(app, alice, orderBody(q.auditId, { address: mxAddress }));
    expect(removed.body.error.code).toBe('PRICE_CHANGED');
    await TaxRate.updateOne({ region: 'MX' }, { $set: { rateBps: 1600, isActive: true } });
  });

  it('returns PRICE_CHANGED when a rate appears after an untaxed quote', async () => {
    const q = (await quote({ context: { currency: 'USD', region: 'AR' } })).body.data;
    await TaxRate.create({ region: 'AR', rateBps: 2100, name: 'IVA' });
    const res = await postOrder(app, alice, orderBody(q.auditId));
    expect(res.body.error.code).toBe('PRICE_CHANGED');
    await TaxRate.deleteOne({ region: 'AR' });
  });

  it('orders an untaxed audit exactly as before', async () => {
    const q = (await quote()).body.data;
    const res = await postOrder(app, alice, orderBody(q.auditId));
    expect(res.status).toBe(201);
    expect(res.body.data.tax).toBeUndefined();
    expect(res.body.data.region).toBeUndefined();
    expect(res.body.data.grandTotal).toBe(q.grandTotal);
  });
});

describe('admin tax rates [DoD-4]', () => {
  it('requires a token and the admin role', async () => {
    expect((await request(app).get(`${A}/taxes`)).status).toBe(401);
    expect(
      (
        await request(app)
          .get(`${A}/taxes`)
          .set(...bearer(alice.token))
      ).status,
    ).toBe(403);
    const put = request(app)
      .put(`${A}/taxes/FR`)
      .set(...bearer(alice.token));
    expect((await put.send({ rateBps: 2000, name: 'TVA' })).status).toBe(403);
  });

  it('upserts and lists rates sorted by region', async () => {
    const put = (region: string, body: object): request.Test =>
      request(app)
        .put(`${A}/taxes/${region}`)
        .set(...bearer(admin.token))
        .send(body);
    const created = await put('fr', { rateBps: 2000, name: 'TVA' });
    expect(created.status).toBe(200);
    expect(created.body.data).toEqual({ region: 'FR', rateBps: 2000, name: 'TVA', isActive: true });
    const updated = await put('FR', { rateBps: 2100, name: 'TVA', isActive: false });
    expect(updated.body.data).toMatchObject({ rateBps: 2100, isActive: false });
    const list = await request(app)
      .get(`${A}/taxes`)
      .set(...bearer(admin.token));
    const regions = (list.body.data as Array<{ region: string }>).map((r) => r.region);
    expect(regions).toEqual([...regions].sort());
    expect(regions).toContain('FR');
  });

  it('rejects invalid bodies and regions with 400', async () => {
    const put = (region: string, body: object): request.Test =>
      request(app)
        .put(`${A}/taxes/${region}`)
        .set(...bearer(admin.token))
        .send(body);
    expect((await put('FRA', { rateBps: 1, name: 'x' })).status).toBe(400);
    expect((await put('F1', { rateBps: 1, name: 'x' })).status).toBe(400);
    expect((await put('FR', { rateBps: 10001, name: 'x' })).status).toBe(400);
    expect((await put('FR', { rateBps: 1.5, name: 'x' })).status).toBe(400);
    expect((await put('FR', { rateBps: 10 })).status).toBe(400);
    expect((await put('FR', { rateBps: 10, name: 'x', extra: 1 })).status).toBe(400);
  });
});
