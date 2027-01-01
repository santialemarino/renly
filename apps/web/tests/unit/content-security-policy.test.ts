import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy, createNonce } from '@/lib/content-security-policy';

const directive = (policy: string, name: string) =>
  policy.split('; ').find((entry) => entry.startsWith(`${name} `));

describe('contentSecurityPolicy', () => {
  it("runs only this site's files and scripts carrying the nonce", () => {
    const policy = contentSecurityPolicy('abc', false);
    expect(directive(policy, 'script-src')).toBe("script-src 'self' 'nonce-abc'");
    expect(directive(policy, 'default-src')).toBe("default-src 'self'");
  });

  it('allows eval in development only', () => {
    expect(contentSecurityPolicy('abc', true)).toContain("'unsafe-eval'");
    expect(contentSecurityPolicy('abc', false)).not.toContain("'unsafe-eval'");
  });
});

describe('createNonce', () => {
  it('is new each time and in the alphabet Next accepts', () => {
    const nonces = Array.from({ length: 50 }, createNonce);
    expect(new Set(nonces).size).toBe(50);
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/_-]+={0,2}$/);
  });
});
