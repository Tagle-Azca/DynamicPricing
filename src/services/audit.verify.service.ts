import mongoose from 'mongoose';
import { PricingAudit } from '../models/pricingAudit.model';
import { AppError } from '../errors/AppError';
import type { AuditSnapshot } from '../dtos/audit.dto';
import type { VerifyAuditsBody } from '../dtos/adminAudit.dto';
import { EXPORT_MAX_ROWS, isChecksumValid } from './audit.query.service';

export interface VerifyReport {
  checked: number;
  valid: number;
  invalid: string[];
  missing: string[];
}

async function loadRange(body: VerifyAuditsBody, maxRows: number): Promise<AuditSnapshot[]> {
  const filter = {
    createdAt: mongoose.trusted({
      ...(body.from ? { $gte: body.from } : {}),
      ...(body.to ? { $lte: body.to } : {}),
    }),
  };
  const docs = await PricingAudit.find(filter)
    .select('-_id')
    .sort({ createdAt: 1 })
    .limit(maxRows + 1)
    .lean<AuditSnapshot[]>();
  if (docs.length > maxRows) {
    throw new AppError(
      422,
      'EXPORT_TOO_LARGE',
      `More than ${maxRows} audits match; narrow the from/to range`,
    );
  }
  return docs;
}

/** Recomputes the checksum of the requested audits; response never carries audit bodies. */
export async function verifyAudits(
  body: VerifyAuditsBody,
  maxRows: number = EXPORT_MAX_ROWS,
): Promise<VerifyReport> {
  const ids = body.auditIds;
  const docs = ids
    ? await PricingAudit.find({ auditId: mongoose.trusted({ $in: ids }) })
        .select('-_id')
        .lean<AuditSnapshot[]>()
    : await loadRange(body, maxRows);
  const invalid = docs.filter((d) => !isChecksumValid(d)).map((d) => d.auditId);
  const found = new Set(docs.map((d) => d.auditId));
  const missing = ids ? ids.filter((id) => !found.has(id)) : [];
  return { checked: docs.length, valid: docs.length - invalid.length, invalid, missing };
}
