import type { ClientSession } from 'mongoose';
import { CouponEvent } from '../models/couponEvent.model';
import type { CouponEventType } from '../models/couponEvent.model';

export interface CouponEventInput {
  auditId: string;
  couponCode: string;
  userId: string;
  reservationId: string;
  discount: number;
}

/** Appends one event in the caller's transaction, so it commits or rolls back with the state change. */
export async function recordCouponEvent(
  type: CouponEventType,
  input: CouponEventInput,
  at: Date,
  session: ClientSession,
): Promise<void> {
  await CouponEvent.create([{ ...input, type, at }], { session });
}

export async function listCouponEvents(
  auditId: string,
): Promise<Array<{ type: CouponEventType; couponCode: string; reservationId: string; at: Date }>> {
  return CouponEvent.find({ auditId: { $eq: auditId } })
    .select('-_id type couponCode reservationId at')
    .sort({ at: 1 })
    .lean();
}
