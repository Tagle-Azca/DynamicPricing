import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import type { Express } from 'express';
import { buildApp, closeDatabase, openDatabase } from './helpers/app';
import { bearer, createTestUser } from './helpers/users';
import type { TestUser } from './helpers/users';
import { seedPricingData } from './helpers/fixtures';
import { calculate } from './helpers/pricing';
import { bigCart, orderBody, postOrder } from './helpers/orders';
import { createCoupon } from './helpers/coupons';
import { CouponEvent } from '../src/models/couponEvent.model';
import { CouponReservation } from '../src/models/couponReservation.model';
import { reserveCoupon } from '../src/services/coupon.reserve';
import { releaseExpiredReservations } from '../src/services/coupon.release';

let app: Express;
let alice: TestUser;
let admin: TestUser;
let seq = 0;

async function quoteWith(code: string, user = alice): Promise<{ auditId: string; rid: string }> {
  seq += 1;
  const res = await calculate(app, user, `ev-${seq}`, {
    ...bigCart,
    delivery: 'standard',
    couponCode: code,
  });
  expect(res.status).toBe(200);
  return { auditId: res.body.data.auditId, rid: res.body.data.coupon.reservationId };
}

async function types(auditId: string): Promise<string[]> {
  const events = await CouponEvent.find({ auditId }).sort({ at: 1, _id: 1 }).lean();
  return events.map((e) => e.type);
}

beforeAll(async () => {
  await openDatabase('test_coupon_events');
  await seedPricingData();
  app = buildApp();
  alice = await createTestUser(app, 'customer', 'alice');
  admin = await createTestUser(app, 'admin', 'root');
});
afterAll(closeDatabase);

describe('coupon events [DoD-6]', () => {
  it('writes RESERVED on quote and RELEASED on DELETE', async () => {
    await createCoupon('EV-REL', { maxUses: 5 });
    const { auditId, rid } = await quoteWith('EV-REL');
    expect(await types(auditId)).toEqual(['RESERVED']);
    const del = await request(app)
      .delete(`/api/v1/coupons/reservations/${rid}`)
      .set(...bearer(alice.token));
    expect(del.status).toBe(200);
    expect(await types(auditId)).toEqual(['RESERVED', 'RELEASED']);
    const ev = await CouponEvent.findOne({ auditId, type: 'RELEASED' }).lean();
    expect(ev).toMatchObject({ couponCode: 'EV-REL', userId: alice.id, reservationId: rid });
    expect(ev?.discount).toBeGreaterThan(0);
  });

  it('writes RELEASED then RESERVED on a same-code requote', async () => {
    await createCoupon('EV-RQ', { maxUses: 5 });
    const first = await quoteWith('EV-RQ');
    const res = await calculate(app, alice, `ev-${seq}`, {
      ...bigCart,
      delivery: 'express',
      couponCode: 'EV-RQ',
    });
    expect(res.status).toBe(200);
    expect(await types(first.auditId)).toEqual(['RESERVED', 'RELEASED']);
    expect(await types(res.body.data.auditId)).toEqual(['RESERVED']);
  });

  it('writes EXPIRED from the sweeper', async () => {
    await createCoupon('EV-EXP', { maxUses: 5 });
    const { auditId } = await quoteWith('EV-EXP');
    await CouponReservation.updateOne({ auditId }, { $set: { expiresAt: new Date(0) } });
    expect(await releaseExpiredReservations()).toBeGreaterThanOrEqual(1);
    expect(await types(auditId)).toEqual(['RESERVED', 'EXPIRED']);
  });

  it('writes EXPIRED from the in-reserve cleanup', async () => {
    await createCoupon('EV-CLN', { maxUses: 5 });
    const { auditId } = await quoteWith('EV-CLN');
    await CouponReservation.updateOne({ auditId }, { $set: { expiresAt: new Date(0) } });
    const cartId = `ev-${seq}`;
    const again = await calculate(app, alice, cartId, {
      ...bigCart,
      delivery: 'standard',
      couponCode: 'EV-CLN',
    });
    expect(again.status).toBe(200);
    expect(await types(auditId)).toEqual(['RESERVED', 'RELEASED']);
  });

  it('writes CONSUMED when the order is placed', async () => {
    await createCoupon('EV-CON', { maxUses: 5 });
    const { auditId } = await quoteWith('EV-CON');
    expect((await postOrder(app, alice, orderBody(auditId))).status).toBe(201);
    expect(await types(auditId)).toEqual(['RESERVED', 'CONSUMED']);
    await postOrder(app, alice, orderBody(auditId));
    expect(await types(auditId)).toEqual(['RESERVED', 'CONSUMED']);
  });

  it('leaves no event when the transaction rolls back', async () => {
    await createCoupon('EV-RB', { maxUses: 5 });
    const auditId = '11111111-1111-4111-8111-111111111111';
    await expect(
      mongoose.connection.transaction(async (session) => {
        await reserveCoupon(
          {
            code: 'EV-RB',
            userId: alice.id,
            cartId: 'rb-cart',
            auditId,
            subtotal: 10000,
            currency: 'USD',
            now: new Date(),
            ttlSeconds: 900,
          },
          session,
        );
        expect(await CouponEvent.countDocuments({ auditId }).session(session)).toBe(1);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await CouponEvent.countDocuments({ auditId })).toBe(0);
    expect(await CouponReservation.countDocuments({ auditId })).toBe(0);
  });

  it('rejects updates and deletes like audits', async () => {
    const ev = await CouponEvent.findOne({}).lean();
    expect(ev).not.toBeNull();
    await expect(
      CouponEvent.updateOne({ _id: ev?._id }, { $set: { discount: 0 } }),
    ).rejects.toThrow();
    await expect(CouponEvent.deleteOne({ _id: ev?._id })).rejects.toThrow();
    await expect(CouponEvent.deleteMany({})).rejects.toThrow();
    await expect(CouponEvent.findOneAndUpdate({}, { $set: { discount: 0 } })).rejects.toThrow();
    const doc = await CouponEvent.findOne({});
    await expect(doc?.deleteOne()).rejects.toThrow();
  });
});

describe('couponEvents on the audit endpoints [DoD-7]', () => {
  it('admin audit lists ordered events; empty for audits without coupons', async () => {
    await createCoupon('EV-ADM', { maxUses: 5 });
    const { auditId } = await quoteWith('EV-ADM');
    await postOrder(app, alice, orderBody(auditId));
    const res = await request(app)
      .get(`/api/v1/admin/audits/${auditId}`)
      .set(...bearer(admin.token));
    expect(res.status).toBe(200);
    const events = res.body.data.couponEvents as Array<{ type: string; at: string }>;
    expect(events.map((e) => e.type)).toEqual(['RESERVED', 'CONSUMED']);
    expect(Object.keys(events[0] ?? {}).sort()).toEqual([
      'at',
      'couponCode',
      'reservationId',
      'type',
    ]);
    expect(events[0]!.at <= events[1]!.at).toBe(true);

    seq += 1;
    const plain = await calculate(app, alice, `ev-${seq}`, bigCart);
    const none = await request(app)
      .get(`/api/v1/admin/audits/${plain.body.data.auditId}`)
      .set(...bearer(admin.token));
    expect(none.body.data.couponEvents).toEqual([]);
  });

  it('customer audit endpoint is unchanged', async () => {
    await createCoupon('EV-CUS', { maxUses: 5 });
    const { auditId } = await quoteWith('EV-CUS');
    const res = await request(app)
      .get(`/api/v1/pricing/audit/${auditId}`)
      .set(...bearer(alice.token));
    expect(res.status).toBe(200);
    expect(res.body.data.couponEvents).toBeUndefined();
  });
});
