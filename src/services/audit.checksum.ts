import { createHash } from 'node:crypto';
import type { ShippingOption } from '../config/shipping';
import type { TaxBlock } from '../dtos/tax.dto';
import type { AuditCoupon, CartItem, PricingContext, PricingResult } from '../dtos/pricing.dto';

export interface ChecksumParts {
  auditId: string;
  cartId: string;
  context: PricingContext;
  items: CartItem[];
  result: PricingResult;
  coupon?: AuditCoupon;
  shipping?: ShippingOption;
  tax?: TaxBlock;
}

/** Coupon, shipping and tax join the checksummed snapshot only when present, so old audits verify. */
export function checksumSnapshot(p: ChecksumParts): Record<string, unknown> {
  const { auditId, cartId, context, items, result, coupon, shipping, tax } = p;
  return {
    auditId,
    cartId,
    context,
    items,
    result,
    ...(coupon ? { coupon } : {}),
    ...(shipping ? { shipping } : {}),
    ...(tax ? { tax } : {}),
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      if (obj[key] !== undefined) sorted[key] = canonicalize(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

// Unkeyed SHA-256: detects accidental or naive edits only, not a writer who can recompute it.
export function computeChecksum(snapshot: unknown): string {
  return createHash('sha256').update(canonicalJson(snapshot)).digest('hex');
}
