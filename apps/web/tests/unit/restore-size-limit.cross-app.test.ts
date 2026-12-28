import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { MAX_RESTORE_FILE_BYTES } from '@/lib/constants/restore';

/*
 * A backup crosses three limits on its way in: the check in the browser, Next's server-action body
 * limit, and the API's body limit. The browser's has to be the one that is hit first, because it is the
 * only one that can say what went wrong.
 */

const WEB = join(__dirname, '..', '..');
const MIDDLEWARE = join(WEB, '..', 'api', 'app', 'middleware.py');

// Next stops passing a request body through proxy.ts past this size (its default, which we don't set).
const NEXT_PROXY_BODY_LIMIT = 10 * 1024 * 1024;

// The server-action call wraps the file in form fields of its own; this is far more than they take.
const FORM_OVERHEAD = 64 * 1024;

describe('the restore file-size limit', () => {
  it('is the same number in the browser and in the API', () => {
    const match = /^MAX_RESTORE_FILE_BYTES = (\d+) \* 1024 \* 1024$/m.exec(
      readFileSync(MIDDLEWARE, 'utf8'),
    );
    expect(Number(match?.[1]) * 1024 * 1024).toBe(MAX_RESTORE_FILE_BYTES);
  });

  it('fits through the server-action limit, which fits through the proxy', () => {
    const match = /^\s*bodySizeLimit: '(\d+)mb',$/m.exec(
      readFileSync(join(WEB, 'next.config.js'), 'utf8'),
    );
    const actionLimit = Number(match?.[1]) * 1024 * 1024;
    expect(actionLimit).toBeGreaterThanOrEqual(MAX_RESTORE_FILE_BYTES + FORM_OVERHEAD);
    expect(actionLimit).toBeLessThan(NEXT_PROXY_BODY_LIMIT);
  });
});
