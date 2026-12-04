import { loadEnv } from '../config/env';
import { connectDatabase, disconnectDatabase } from '../config/database';
import { initModels } from '../models';
import { Campaign } from '../models/campaign.model';
import { Product } from '../models/product.model';
import { Coupon } from '../models/coupon.model';
import { CouponReservation } from '../models/couponReservation.model';
import { TaxRate } from '../models/taxRate.model';
import { User } from '../models/user.model';
import { createUser } from '../services/user.service';
import type { Env } from '../config/env';
import { CATALOG, TAX_RATES, buildCampaigns, buildCoupons } from './seedData';
import { seedRefusal } from './seedGuard';

export async function seedDatabase(now: Date = new Date()): Promise<void> {
  await initModels();
  await Promise.all([
    Campaign.deleteMany({}),
    Coupon.deleteMany({}),
    CouponReservation.deleteMany({}),
    Product.deleteMany({}),
  ]);
  await Campaign.insertMany(buildCampaigns(now));
  await Coupon.insertMany(buildCoupons(now));
  await Product.insertMany(CATALOG);
  // Upsert only: demo rates never overwrite an admin's other regions.
  await TaxRate.bulkWrite(
    TAX_RATES.map((r) => ({
      updateOne: {
        filter: { region: r.region },
        update: { $set: { ...r, isActive: true } },
        upsert: true,
      },
    })),
  );
}

async function seedAdmin(env: Env): Promise<void> {
  if (!env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) {
    console.log('Admin seeding skipped (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set)');
    return;
  }
  if (await User.exists({ email: env.SEED_ADMIN_EMAIL.toLowerCase() })) {
    console.log('Admin user already exists, left unchanged');
    return;
  }
  await createUser(env.SEED_ADMIN_EMAIL, env.SEED_ADMIN_PASSWORD, 'admin', env.BCRYPT_ROUNDS);
  console.log(`Admin user created: ${env.SEED_ADMIN_EMAIL}`);
}

async function main(): Promise<void> {
  const env = loadEnv();
  const force = process.argv.includes('--force');
  const refusal = seedRefusal(env.NODE_ENV, env.MONGODB_URI, force);
  if (refusal) {
    console.error(
      `Seed refused: ${refusal}. It deletes products, campaigns, coupons and reservations. ` +
        'Use only on a development database; to override on purpose run: npm run seed -- --force',
    );
    process.exit(1);
  }
  console.log(`Seeding the database${force ? ' (--force)' : ''}`);
  await connectDatabase(env.MONGODB_URI);
  await seedDatabase();
  await seedAdmin(env);
  console.log(
    'Seed complete: products, campaigns, coupons and reservations reset (audits untouched)',
  );
  await disconnectDatabase();
}

if (require.main === module) {
  main().catch((err: unknown) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
