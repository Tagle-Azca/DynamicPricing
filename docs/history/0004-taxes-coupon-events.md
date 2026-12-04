---
id: 0004
date: 2026-12-03
type: feat
status: accepted
branch: taxes-coupon-events
run: 20261203-taxes-coupon-events
checkpoint: 62fd34b
supersedes:
superseded-by:
summary: Add regional taxes with fiscal report, coupon events in the audit trail, bulk verify
---

# 0004. Regional taxes, coupon events and bulk verify

## Request

Finish the last two pending items in docs/DELIVERY2.md: regional taxes with a fiscal-period export, and coupon events in the audit trail with a bulk-verify endpoint.

## Why (context and problem)

Quotes and orders had no tax, so totals were not fiscally usable. Coupon state changes (reserve, release, expire, consume) left no trace next to the audit, and admins could only verify audits one at a time.

## Decision

- Tax rates live in a `TaxRate` collection (basis points per region), edited by admins. Reason: rates change without a deploy.
- Tax base is the total after rules and coupon, excluding shipping; amount is rounded to integer cents. Reason: simple, predictable, matches the cents rule.
- The audit stores `tax` and the checksum includes it only when present. Reason: old audits must still verify (decision 0001).
- Orders honour the audited tax; a changed, added or removed rate gives `PRICE_CHANGED`. Reason: orders honour only the audited price (decision 0003).
- Coupon events are an append-only, immutable collection written in the same transaction as each state change. Reason: audits stay immutable and no event can exist without its change.
- Bulk verify returns only counts and ids (`valid`, `invalid`, `missing`), never document bodies.

## Alternatives considered

Tax on shipping, per-product tax classes, tax-inclusive prices, hash-chained events and an admin UI for taxes were left out of scope.

## What changed

- Quotes, audits and orders carry `tax` and `region`; `grandTotal` includes tax. Checkout shows a Tax row.
- Admin: `GET /taxes`, `PUT /taxes/:region`, `GET /tax/report` (by `period` or `from`/`to`, JSON or CSV, summary per region and currency).
- Coupon events (`RESERVED`, `RELEASED`, `EXPIRED`, `CONSUMED`) appear in `GET /admin/audits/:auditId`.
- `POST /admin/audits/verify` checks many audits by ids or by date range.

Files: `src/services/tax.*.ts`, `src/services/coupon.events.ts`, `src/services/audit.verify.service.ts`, `src/models/{taxRate,couponEvent}.model.ts`, `src/routes/adminTax.routes.ts`, `docs/openapi.yaml`, `docs/DELIVERY2.md`.

## Consequences

- `grandTotal` is still absent when no delivery is sent; `tax` is returned anyway.
- Orders without tax report their post-discount total as `taxableBase`.
- Old audits have no events. Events are not tamper-evident (no hash chain).
- The checkout Tax row was checked at source level only, not in a browser.

## Verification

All [DoD-1..11] PASS. Gate on the final revision, run by the main session: format, lint, typecheck clean; 287 tests pass; standards 0 fail, 3 soft size warnings. The Coder reports evidence 61/61. No independent Tester (user declined). Overall: PASS.

## Where to change this later

Tax math: `src/services/tax.service.ts`. Fiscal report: `src/services/tax.report.ts`. Events: `src/services/coupon.events.ts`. Bulk verify: `src/services/audit.verify.service.ts`. Handle: "the tax rate", "the coupon events" or "bulk verify".
