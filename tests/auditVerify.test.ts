import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildApp, closeDatabase, openDatabase } from './helpers/app';
import { bearer, createTestUser } from './helpers/users';
import type { TestUser } from './helpers/users';
import { seedPricingData } from './helpers/fixtures';
import { newAudit } from './helpers/pricing';
import { PricingAudit } from '../src/models/pricingAudit.model';
import { verifyAudits } from '../src/services/audit.verify.service';

let app: Express;
let admin: TestUser;
let alice: TestUser;
let ids: string[] = [];
let corrupted = '';
const URL = '/api/v1/admin/audits/verify';

function verify(body: unknown, user: TestUser = admin): request.Test {
  return request(app)
    .post(URL)
    .set(...bearer(user.token))
    .send(body as object);
}

beforeAll(async () => {
  await openDatabase('test_audit_verify');
  await seedPricingData();
  app = buildApp();
  admin = await createTestUser(app, 'admin', 'root');
  alice = await createTestUser(app, 'customer', 'alice');
  for (let i = 0; i < 3; i += 1) ids.push(await newAudit(app, alice, `ver-${i}`));
  const source = await PricingAudit.findOne({ auditId: ids[0] }).select('-_id').lean();
  corrupted = randomUUID();
  // Inserted through the raw collection: a stale checksum that no model hook can stop.
  await PricingAudit.collection.insertOne({ ...source, auditId: corrupted, checksum: 'bad' });
  ids = [...ids, corrupted];
});
afterAll(closeDatabase);

describe('POST /admin/audits/verify [DoD-8]', () => {
  it('is admin only', async () => {
    expect((await request(app).post(URL).send({ auditIds: ids })).status).toBe(401);
    expect((await verify({ auditIds: ids }, alice)).status).toBe(403);
  });

  it('verifies a list of ids and reports invalid and missing', async () => {
    const unknown = randomUUID();
    const res = await verify({ auditIds: [...ids, ids[0], unknown] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      checked: 4,
      valid: 3,
      invalid: [corrupted],
      missing: [unknown],
    });
  });

  it('verifies a date range without listing missing ids', async () => {
    const res = await verify({ from: '2000-01-01', to: '2999-01-01' });
    expect(res.body.data).toEqual({ checked: 4, valid: 3, invalid: [corrupted], missing: [] });
    const empty = await verify({ from: '2000-01-01', to: '2000-01-02' });
    expect(empty.body.data).toEqual({ checked: 0, valid: 0, invalid: [], missing: [] });
    expect((await verify({ from: '2000-01-01' })).status).toBe(200);
  });

  it('enforces the range cap with 422', async () => {
    await expect(verifyAudits({ from: new Date(0) }, 2)).rejects.toMatchObject({
      statusCode: 422,
      code: 'EXPORT_TOO_LARGE',
    });
  });

  it('rejects invalid bodies with 400', async () => {
    for (const body of [
      {},
      { auditIds: [] },
      { auditIds: ['not-a-uuid'] },
      { auditIds: Array.from({ length: 501 }, () => randomUUID()) },
      { auditIds: ids, from: '2020-01-01' },
      { from: '2020-02-01', to: '2020-01-01' },
      { from: 'nope' },
      { auditIds: ids, extra: true },
    ]) {
      expect((await verify(body)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
    }
  });
});
