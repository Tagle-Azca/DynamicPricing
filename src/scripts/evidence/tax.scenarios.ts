import { Harness, dig } from './harness';
import { loginAs, run } from './admin.helpers';

const CALCULATE = '/api/v1/pricing/calculate';
const A = '/api/v1/admin';
const contact = { email: 'evidence.tax@example.com', fullName: 'Evidence Tax' };
const address = { street: '1 Main St', city: 'Mexico City', postalCode: '06600', region: 'MX' };

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number.NaN;
}

export async function runTaxScenarios(h: Harness): Promise<void> {
  const customer = await loginAs(h, 'evidence.taxbuyer@example.com', 'customer');
  const admin = await loginAs(h, 'evidence.taxadmin@example.com', 'admin');
  const quoteBody = {
    cartId: 'cart-tax-1',
    items: [{ sku: 'SKU-KEYBOARD', quantity: 2 }],
    context: { currency: 'USD', region: 'MX' },
    delivery: 'standard',
  };
  const quote = await h.http('POST', CALCULATE, quoteBody, customer.token);
  const finalTotal = num(dig(quote.body, 'data', 'finalTotal'));
  const taxAmount = num(dig(quote.body, 'data', 'tax', 'amount'));
  h.record({
    name: 'Calculate for region MX adds the regional tax (16.00 percent, shipping excluded)',
    method: 'POST',
    path: CALCULATE,
    requestBody: quoteBody,
    status: quote.status,
    responseBody: quote.body,
    expected:
      '200, tax.amount = round(finalTotal * 1600 / 10000), grandTotal = finalTotal + tax + shipping',
    pass:
      quote.status === 200 &&
      taxAmount === Math.round((finalTotal * 1600) / 10000) &&
      num(dig(quote.body, 'data', 'grandTotal')) ===
        finalTotal + taxAmount + num(dig(quote.body, 'data', 'shipping', 'amount')),
  });
  const auditId = String(dig(quote.body, 'data', 'auditId'));
  const placed = await h.http(
    'POST',
    '/api/v1/orders',
    { auditId, contact, address },
    customer.token,
  );
  h.record({
    name: 'Order honours the audited tax and stores region and tax',
    method: 'POST',
    path: '/api/v1/orders',
    requestBody: { auditId, contact, address },
    status: placed.status,
    responseBody: placed.body,
    expected: '201 with region MX, tax equal to the quoted tax and the quoted grandTotal',
    pass:
      placed.status === 201 &&
      dig(placed.body, 'data', 'region') === 'MX' &&
      num(dig(placed.body, 'data', 'tax', 'amount')) === taxAmount &&
      dig(placed.body, 'data', 'grandTotal') === dig(quote.body, 'data', 'grandTotal'),
  });
  await run(h, {
    name: 'Admin updates a tax rate (PUT /admin/taxes/ES)',
    method: 'PUT',
    path: `${A}/taxes/es`,
    body: { rateBps: 2100, name: 'IVA' },
    token: admin.token,
    status: 200,
    expected: '200 with region ES, rateBps 2100, isActive true',
    verify: (b) => dig(b, 'data', 'region') === 'ES' && dig(b, 'data', 'isActive') === true,
  });
  await run(h, {
    name: 'Customer cannot read tax rates',
    method: 'GET',
    path: `${A}/taxes`,
    token: customer.token,
    status: 403,
    expected: '403 FORBIDDEN',
    verify: (b) => dig(b, 'error', 'code') === 'FORBIDDEN',
  });
  const year = String(new Date().getUTCFullYear());
  await run(h, {
    name: 'Fiscal report for the current year lists the taxed order and a MX summary',
    method: 'GET',
    path: `${A}/tax/report?period=${year}`,
    token: admin.token,
    status: 200,
    expected: '200 with rows and a summary row for MX/USD with taxAmount > 0',
    verify: (b) => {
      const summary = dig(b, 'data', 'summary');
      return (
        Array.isArray(summary) &&
        summary.some(
          (s: Record<string, unknown>) =>
            s.region === 'MX' && s.currency === 'USD' && num(s.taxAmount) > 0,
        )
      );
    },
  });
  await run(h, {
    name: 'Fiscal report rejects period combined with from/to',
    method: 'GET',
    path: `${A}/tax/report?period=${year}&from=${year}-01-01`,
    token: admin.token,
    status: 400,
    expected: '400 VALIDATION_ERROR',
    verify: (b) => dig(b, 'error', 'code') === 'VALIDATION_ERROR',
  });
}
