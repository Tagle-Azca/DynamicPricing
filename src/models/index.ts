import { Campaign } from './campaign.model';
import { Coupon } from './coupon.model';
import { CouponEvent } from './couponEvent.model';
import { CouponReservation } from './couponReservation.model';
import { Order } from './order.model';
import { PricingAudit } from './pricingAudit.model';
import { Product } from './product.model';
import { TaxRate } from './taxRate.model';
import { User } from './user.model';
import { prepareReservationIndexes } from './reservationIndexes';

export async function initModels(): Promise<void> {
  await Promise.all(
    [
      Campaign,
      Coupon,
      CouponEvent,
      CouponReservation,
      Order,
      PricingAudit,
      Product,
      TaxRate,
      User,
    ].map((m) => m.init()),
  );
  await prepareReservationIndexes();
}
