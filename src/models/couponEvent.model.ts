import { Schema, model } from 'mongoose';
import { AppError } from '../errors/AppError';

export const COUPON_EVENT_TYPES = ['RESERVED', 'RELEASED', 'EXPIRED', 'CONSUMED'] as const;
export type CouponEventType = (typeof COUPON_EVENT_TYPES)[number];

export interface CouponEventDoc {
  auditId: string;
  couponCode: string;
  userId: string;
  reservationId: string;
  type: CouponEventType;
  discount: number;
  at: Date;
}

const couponEventSchema = new Schema<CouponEventDoc>(
  {
    auditId: { type: String, required: true, immutable: true },
    couponCode: { type: String, required: true, immutable: true },
    userId: { type: String, required: true, immutable: true },
    reservationId: { type: String, required: true, immutable: true },
    type: { type: String, enum: COUPON_EVENT_TYPES, required: true, immutable: true },
    discount: { type: Number, required: true, immutable: true, validate: Number.isInteger },
    at: { type: Date, required: true, immutable: true },
  },
  { collection: 'coupon_events', versionKey: false, strict: 'throw', timestamps: false },
);

function rejectMutation(): never {
  throw new AppError(409, 'COUPON_EVENT_IMMUTABLE', 'Coupon events are append-only');
}

const mutatingOps = [
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
] as const;

for (const op of mutatingOps) couponEventSchema.pre(op, rejectMutation);
couponEventSchema.pre('bulkWrite', rejectMutation);
couponEventSchema.pre('updateOne', { document: true, query: false }, rejectMutation);
couponEventSchema.pre('deleteOne', { document: true, query: false }, rejectMutation);
couponEventSchema.pre('save', function (): void {
  if (!this.isNew) rejectMutation();
});
couponEventSchema.index({ auditId: 1, at: 1 });

export const CouponEvent = model<CouponEventDoc>('CouponEvent', couponEventSchema);
