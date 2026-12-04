import mongoose from 'mongoose';
import { Order } from '../models/order.model';
import type { OrderDoc } from '../models/order.model';
import { AppError } from '../errors/AppError';
import type { TaxReport, TaxReportQuery, TaxReportRow, TaxSummaryRow } from '../dtos/tax.dto';
import { EXPORT_MAX_ROWS } from './audit.query.service';
import { periodRange } from './tax.period';

function toRow(o: OrderDoc): TaxReportRow {
  return {
    orderNumber: o.orderNumber,
    createdAt: o.createdAt,
    region: o.region ?? '',
    currency: o.currency,
    taxableBase: o.tax?.base ?? o.subtotal - o.totalDiscount - o.couponDiscount,
    rateBps: o.tax?.rateBps ?? 0,
    taxAmount: o.tax?.amount ?? 0,
    grandTotal: o.grandTotal,
  };
}

export function summarize(rows: TaxReportRow[]): TaxSummaryRow[] {
  const groups = new Map<string, TaxSummaryRow>();
  for (const r of rows) {
    const key = `${r.region}|${r.currency}`;
    const g = groups.get(key) ?? {
      region: r.region,
      currency: r.currency,
      orders: 0,
      taxableBase: 0,
      taxAmount: 0,
    };
    g.orders += 1;
    g.taxableBase += r.taxableBase;
    g.taxAmount += r.taxAmount;
    groups.set(key, g);
  }
  return [...groups.values()].sort(
    (a, b) => a.region.localeCompare(b.region) || a.currency.localeCompare(b.currency),
  );
}

/** Confirmed sales (orders) created inside the period or from/to range. */
export async function taxReport(
  query: TaxReportQuery,
  maxRows: number = EXPORT_MAX_ROWS,
): Promise<TaxReport> {
  const range = query.period ? periodRange(query.period) : null;
  const from = range?.from ?? query.from;
  const to = range?.to ?? query.to;
  const filter: Record<string, unknown> = {};
  if (from || to) {
    filter.createdAt = mongoose.trusted({
      ...(from ? { $gte: from } : {}),
      ...(to ? { $lte: to } : {}),
    });
  }
  const docs = await Order.find(filter)
    .sort({ createdAt: 1 })
    .limit(maxRows + 1)
    .lean<OrderDoc[]>();
  if (docs.length > maxRows) {
    throw new AppError(
      422,
      'EXPORT_TOO_LARGE',
      `More than ${maxRows} orders match; narrow the period or from/to range`,
    );
  }
  const rows = docs.map(toRow);
  return {
    ...(query.period ? { period: query.period } : {}),
    ...(from ? { from: from.toISOString() } : {}),
    ...(to ? { to: to.toISOString() } : {}),
    rows,
    summary: summarize(rows),
  };
}
