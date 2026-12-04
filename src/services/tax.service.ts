import { TaxRate } from '../models/taxRate.model';
import type { TaxBlock } from '../dtos/tax.dto';

/** Pure rounding rule: half up to integer cents on a base that excludes shipping. */
export function taxAmount(base: number, rateBps: number): number {
  return Math.round((base * rateBps) / 10000);
}

/** Current tax for a region on `base` (finalTotal), or undefined when no active rate applies. */
export async function computeTax(
  region: string | undefined,
  base: number,
): Promise<TaxBlock | undefined> {
  if (!region) return undefined;
  const rate = await TaxRate.findOne({ region: { $eq: region }, isActive: true }).lean();
  if (!rate || rate.rateBps <= 0) return undefined;
  return {
    region,
    name: rate.name,
    rateBps: rate.rateBps,
    base,
    amount: taxAmount(base, rate.rateBps),
  };
}

export function sameTax(a: TaxBlock | undefined, b: TaxBlock | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    a.region === b.region &&
    a.name === b.name &&
    a.rateBps === b.rateBps &&
    a.base === b.base &&
    a.amount === b.amount
  );
}
