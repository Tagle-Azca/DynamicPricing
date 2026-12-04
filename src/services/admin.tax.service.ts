import { TaxRate } from '../models/taxRate.model';
import type { TaxRateDoc } from '../models/taxRate.model';
import type { PutTaxRate } from '../dtos/tax.dto';

const HIDE = '-_id -createdAt -updatedAt';

export async function listTaxRates(): Promise<TaxRateDoc[]> {
  return TaxRate.find({}).select(HIDE).sort({ region: 1 }).lean<TaxRateDoc[]>();
}

export async function putTaxRate(region: string, body: PutTaxRate): Promise<TaxRateDoc> {
  const rate = await TaxRate.findOneAndUpdate(
    { region: { $eq: region } },
    {
      $set: {
        rateBps: body.rateBps,
        name: body.name,
        ...(body.isActive === undefined ? {} : { isActive: body.isActive }),
      },
      $setOnInsert: { region, ...(body.isActive === undefined ? { isActive: true } : {}) },
    },
    { upsert: true, returnDocument: 'after', runValidators: true },
  )
    .select(HIDE)
    .lean<TaxRateDoc>();
  return rate as TaxRateDoc;
}
