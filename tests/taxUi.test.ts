import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const summary = readFileSync(join(__dirname, '..', 'public', 'js', 'order-summary.js'), 'utf8');

describe('checkout tax row [DoD-10]', () => {
  it('renders a Tax row only when the quote carries tax', () => {
    expect(summary).toMatch(/if \(q\.tax\)\s*\n?\s*rows\.push/);
    expect(summary).toContain('q.tax.amount');
  });

  it('formats the server amount with money.js and does no tax math or HTML injection', () => {
    expect(summary).toContain("import { formatMoney } from './money.js'");
    expect(summary).not.toMatch(/rateBps\s*[*/]/);
    expect(summary).not.toMatch(/q\.tax\.[a-z]+\s*[*/+-]\s*\d/);
    expect(summary).not.toContain('innerHTML');
  });
});
