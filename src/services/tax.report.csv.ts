import type { TaxReportRow } from '../dtos/tax.dto';
import { csvCell } from './audit.csv';

const HEAD = [
  'orderNumber',
  'createdAt',
  'region',
  'currency',
  'taxableBase',
  'rateBps',
  'taxAmount',
  'grandTotal',
];

export function taxReportToCsv(rows: TaxReportRow[]): string {
  const lines = rows.map((r) =>
    [
      r.orderNumber,
      new Date(r.createdAt).toISOString(),
      r.region,
      r.currency,
      r.taxableBase,
      r.rateBps,
      r.taxAmount,
      r.grandTotal,
    ]
      .map(csvCell)
      .join(','),
  );
  return [HEAD.join(','), ...lines].join('\n') + '\n';
}
