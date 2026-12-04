import { Schema, model } from 'mongoose';

export interface TaxRateDoc {
  region: string;
  rateBps: number;
  name: string;
  isActive: boolean;
}

const taxRateSchema = new Schema<TaxRateDoc>(
  {
    region: { type: String, required: true, unique: true, match: /^[A-Z]{2}$/ },
    rateBps: { type: Number, required: true, min: 0, max: 10000, validate: Number.isInteger },
    name: { type: String, required: true },
    isActive: { type: Boolean, required: true, default: true },
  },
  { collection: 'tax_rates', versionKey: false, timestamps: true },
);

export const TaxRate = model<TaxRateDoc>('TaxRate', taxRateSchema);
