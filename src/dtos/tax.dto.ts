import { z } from 'zod';
import { regionCode, strictDate } from './admin.common.dto';

/** The tax block stored in audits and orders; every amount is integer cents. */
export interface TaxBlock {
  region: string;
  name: string;
  rateBps: number;
  base: number;
  amount: number;
}

export const taxRegionParamsSchema = z.object({ region: regionCode });

export const putTaxRateSchema = z
  .object({
    rateBps: z.number().int().min(0).max(10000),
    name: z.string().trim().min(1).max(80),
    isActive: z.boolean().optional(),
  })
  .strict();

export type PutTaxRate = z.infer<typeof putTaxRateSchema>;

const periodPattern = /^\d{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$/;

export const taxReportQuerySchema = z
  .object({
    format: z.enum(['json', 'csv']).default('json'),
    period: z.string().regex(periodPattern, 'Expected YYYY, YYYY-MM or YYYY-Qn').optional(),
    from: strictDate.optional(),
    to: strictDate.optional(),
  })
  .refine((v) => !(v.period && (v.from || v.to)), {
    message: 'period cannot be combined with from/to',
    path: ['period'],
  })
  .refine((v) => v.period || v.from || v.to, {
    message: 'Provide period or from/to',
    path: ['period'],
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'from must not be after to',
    path: ['from'],
  });

export type TaxReportQuery = z.infer<typeof taxReportQuerySchema>;

export interface TaxReportRow {
  orderNumber: string;
  createdAt: Date;
  region: string;
  currency: string;
  taxableBase: number;
  rateBps: number;
  taxAmount: number;
  grandTotal: number;
}

export interface TaxSummaryRow {
  region: string;
  currency: string;
  orders: number;
  taxableBase: number;
  taxAmount: number;
}

export interface TaxReport {
  period?: string;
  from?: string;
  to?: string;
  rows: TaxReportRow[];
  summary: TaxSummaryRow[];
}
