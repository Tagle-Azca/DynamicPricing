import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildApp, closeDatabase, openDatabase } from './helpers/app';
import { bearer, createTestUser } from './helpers/users';
import type { TestUser } from './helpers/users';
import { ADDRESS, CONTACT } from './helpers/orders';
import { Order } from '../src/models/order.model';
import { taxReport } from '../src/services/tax.report';
import { periodRange } from '../src/services/tax.period';

let app: Express;
let admin: TestUser;
let alice: TestUser;
const URL = '/api/v1/admin/tax/report';

async function seedOrder(
  orderNumber: string,
  createdAt: string,
  region: string | undefined,
  rateBps: number,
  currency = 'USD',
): Promise<void> {
  const base = 10000;
  const amount = Math.round((base * rateBps) / 10000);
  await Order.create({
    orderNumber,
    auditId: `audit-${orderNumber}`,
    userId: alice.id,
    status: 'CONFIRMED',
    payment: 'DEMO_NOT_CHARGED',
    items: [],
    subtotal: base,
    totalDiscount: 0,
    couponDiscount: 0,
    savings: 0,
    shipping: { method: 'standard', label: 'Standard', eta: '5d', amount: 0 },
    grandTotal: base + amount,
    currency,
    contact: CONTACT,
    address: ADDRESS,
    ...(region ? { region } : {}),
    ...(rateBps > 0 && region ? { tax: { region, name: 'T', rateBps, base, amount } } : {}),
    createdAt: new Date(createdAt),
  });
}

function get(query: string, user: TestUser = admin): request.Test {
  return request(app)
    .get(`${URL}?${query}`)
    .set(...bearer(user.token));
}

beforeAll(async () => {
  await openDatabase('test_tax_report');
  app = buildApp();
  admin = await createTestUser(app, 'admin', 'root');
  alice = await createTestUser(app, 'customer', 'alice');
  await seedOrder('DP-FEB-MX1', '2024-02-10T12:00:00Z', 'MX', 1600);
  await seedOrder('DP-FEB-MX2', '2024-02-29T23:59:59Z', 'MX', 1600);
  await seedOrder('DP-MAY-US1', '2024-05-20T00:00:00Z', 'US', 700);
  await seedOrder('=CMD-NONE', '2024-02-15T00:00:00Z', undefined, 0);
  await seedOrder('DP-DEC-MX0', '2023-12-31T23:59:59Z', 'MX', 1600);
});
afterAll(closeDatabase);

describe('periodRange', () => {
  it('maps year, month and quarter to inclusive UTC ranges', () => {
    expect(periodRange('2024')?.to.toISOString()).toBe('2024-12-31T23:59:59.999Z');
    expect(periodRange('2024-02')?.to.toISOString()).toBe('2024-02-29T23:59:59.999Z');
    expect(periodRange('2024-Q4')?.from.toISOString()).toBe('2024-10-01T00:00:00.000Z');
    expect(periodRange('2024-Q4')?.to.toISOString()).toBe('2024-12-31T23:59:59.999Z');
    expect(periodRange('2024-13')).toBeNull();
  });
});

describe('GET /admin/tax/report [DoD-5]', () => {
  it('is admin only', async () => {
    expect((await request(app).get(`${URL}?period=2024`)).status).toBe(401);
    expect((await get('period=2024', alice)).status).toBe(403);
  });

  it('returns rows and a region/currency summary for a month', async () => {
    const res = await get('period=2024-02');
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.period).toBe('2024-02');
    expect(d.rows).toHaveLength(3);
    expect(d.rows[0]).toMatchObject({
      orderNumber: 'DP-FEB-MX1',
      region: 'MX',
      currency: 'USD',
      taxableBase: 10000,
      rateBps: 1600,
      taxAmount: 1600,
      grandTotal: 11600,
    });
    expect(d.summary).toEqual([
      { region: '', currency: 'USD', orders: 1, taxableBase: 10000, taxAmount: 0 },
      { region: 'MX', currency: 'USD', orders: 2, taxableBase: 20000, taxAmount: 3200 },
    ]);
  });

  it('handles quarters, years and from/to ranges', async () => {
    expect((await get('period=2024-Q2')).body.data.rows).toHaveLength(1);
    expect((await get('period=2024')).body.data.rows).toHaveLength(4);
    const range = await get('from=2023-12-01&to=2024-01-31');
    expect(range.body.data.rows.map((r: { orderNumber: string }) => r.orderNumber)).toEqual([
      'DP-DEC-MX0',
    ]);
    expect(range.body.data.period).toBeUndefined();
  });

  it('exports CSV with a header, attachment name and formula protection', async () => {
    const res = await get('period=2024-02&format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('filename="tax-report.csv"');
    const lines = res.text.trim().split('\n');
    expect(lines[0]).toBe(
      'orderNumber,createdAt,region,currency,taxableBase,rateBps,taxAmount,grandTotal',
    );
    expect(lines).toHaveLength(4);
    expect(res.text).toContain("'=CMD-NONE");
    expect(res.text).not.toMatch(/^=/m);
  });

  it('rejects missing, conflicting and invalid parameters with 400', async () => {
    for (const q of [
      '',
      'format=csv',
      'period=2024&from=2024-01-01',
      'period=2024&to=2024-01-01',
      'period=24',
      'period=2024-13',
      'period=2024-Q5',
      'from=2024-03-01&to=2024-01-01',
      'from=nope',
      'period=2024&format=xml',
    ]) {
      expect((await get(q)).status, q).toBe(400);
    }
  });

  it('answers 422 EXPORT_TOO_LARGE over the cap', async () => {
    await expect(taxReport({ format: 'json', period: '2024' }, 2)).rejects.toMatchObject({
      statusCode: 422,
      code: 'EXPORT_TOO_LARGE',
    });
  });
});
