import type { Server } from 'node:http';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { connectDatabase, disconnectDatabase } from '../../config/database';
import { seedDatabase } from '../seed';
import { createApp } from '../../app';
import { Harness } from './harness';
import { writeReport } from './report';
import { runPricingScenarios } from './pricing.scenarios';
import { runConcurrencyScenario, runCouponScenarios } from './coupon.scenarios';
import { runReservationScenarios } from './reservation.scenarios';
import { runProductScenarios } from './products.scenarios';
import { runImmutabilityScenario } from './immutability.scenario';
import { runAdminScenarios } from './admin.scenarios';
import { runAdminRegionScenarios } from './adminRegions.scenarios';
import { runOrderScenarios } from './order.scenarios';
import { runTaxScenarios } from './tax.scenarios';
import { runCouponEventScenarios } from './couponEvents.scenarios';
import { runBootSmoke } from './bootSmoke.scenario';
import { loginEvidenceCustomer } from './auth.setup';
import { ensureEvidenceSecret, evidenceConfig } from './evidenceConfig';

ensureEvidenceSecret();

async function listen(uri: string): Promise<{ server: Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = createApp(evidenceConfig(uri)).listen(0, () => {
      const { port } = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function main(): Promise<number> {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  let server: Server | undefined;
  try {
    const uri = replSet.getUri('dynamic_pricing_evidence');
    await connectDatabase(uri);
    await seedDatabase();
    const started = await listen(uri);
    server = started.server;
    const h = new Harness(started.baseUrl);
    h.token = await loginEvidenceCustomer(h);

    await runPricingScenarios(h);
    await runCouponScenarios(h);
    await runConcurrencyScenario(h);
    await runReservationScenarios(h);
    await runImmutabilityScenario(h);
    await runProductScenarios(h);
    await runAdminScenarios(h);
    await runAdminRegionScenarios(h);
    await runOrderScenarios(h);
    await runTaxScenarios(h);
    await runCouponEventScenarios(h);
    await runBootSmoke(h, uri);

    const file = await writeReport(h.records);
    const failed = h.records.filter((r) => !r.pass).length;
    console.log(
      `\n${h.records.length - failed}/${h.records.length} scenarios passed. Report: ${file}`,
    );
    return failed === 0 ? 0 : 1;
  } finally {
    if (server) await new Promise<void>((r) => server?.close(() => r()));
    await disconnectDatabase();
    await replSet.stop();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error('Evidence run failed:', err);
    process.exit(1);
  });
