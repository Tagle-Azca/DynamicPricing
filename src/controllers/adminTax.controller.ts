import type { Request, Response } from 'express';
import { listTaxRates, putTaxRate } from '../services/admin.tax.service';
import { taxReport } from '../services/tax.report';
import { taxReportToCsv } from '../services/tax.report.csv';
import type { PutTaxRate, TaxReportQuery } from '../dtos/tax.dto';

export async function listTaxesHandler(_req: Request, res: Response): Promise<void> {
  res.status(200).json({ data: await listTaxRates() });
}

export async function putTaxHandler(req: Request, res: Response): Promise<void> {
  const { region } = req.params as unknown as { region: string };
  res.status(200).json({ data: await putTaxRate(region, req.body as PutTaxRate) });
}

export async function taxReportHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as TaxReportQuery;
  const report = await taxReport(query);
  if (query.format === 'csv') {
    res
      .status(200)
      .type('text/csv')
      .set('Content-Disposition', 'attachment; filename="tax-report.csv"')
      .send(taxReportToCsv(report.rows));
    return;
  }
  res.status(200).json({ data: report });
}
