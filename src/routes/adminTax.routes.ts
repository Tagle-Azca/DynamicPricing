import { Router } from 'express';
import * as h from '../controllers/adminTax.controller';
import { validate } from '../middlewares/validate';
import { asyncHandler } from '../middlewares/asyncHandler';
import { putTaxRateSchema, taxRegionParamsSchema, taxReportQuerySchema } from '../dtos/tax.dto';

/** Mounted inside the admin router, so authenticate + requireRole('admin') already ran. */
export function createAdminTaxRouter(): Router {
  const router = Router();
  router.get('/taxes', asyncHandler(h.listTaxesHandler));
  router.put(
    '/taxes/:region',
    validate('params', taxRegionParamsSchema),
    validate('body', putTaxRateSchema),
    asyncHandler(h.putTaxHandler),
  );
  router.get(
    '/tax/report',
    validate('query', taxReportQuerySchema),
    asyncHandler(h.taxReportHandler),
  );
  return router;
}
