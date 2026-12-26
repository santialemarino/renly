import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

import { ACCOUNT_LIST_CAP } from '@/designs/provenance-reads';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api/accounts', () => ({ getAccounts: vi.fn() }));
vi.mock('@/lib/design-preview', () => ({ isDesignActive: vi.fn() }));

// A cap the web took for higher than it is would call a cut-off list complete.
it('knows where the API cuts the accounts list off', () => {
  const source = readFileSync(
    join(import.meta.dirname, '../../../api/app/utils/pagination.py'),
    'utf8',
  );
  expect(ACCOUNT_LIST_CAP).toBe(Number(/^MAX_LIST_ROWS = (\d+)$/m.exec(source)?.[1]));
});
