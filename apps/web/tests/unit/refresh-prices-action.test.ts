import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchPriceForDate, refreshPrices } from '@/app/(protected)/snapshots/snapshots-actions';

const { authenticatedFetch, rateLimitedMessage } = vi.hoisted(() => ({
  authenticatedFetch: vi.fn(),
  rateLimitedMessage: vi.fn(),
}));

vi.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch }));
vi.mock('@/lib/i18n/api-errors-server', () => ({ rateLimitedMessage }));

describe('refreshPrices', () => {
  beforeEach(() => vi.clearAllMocks());

  it('answers how many prices were stored', async () => {
    authenticatedFetch.mockResolvedValue(Response.json({ prices_stored: 4 }, { status: 202 }));
    await expect(refreshPrices()).resolves.toEqual({ ok: true, pricesStored: 4 });
  });

  it('hands over the rate-limit message, so the toolbar says when to try again', async () => {
    const refused = Response.json({ code: 'rate_limited' }, { status: 429 });
    authenticatedFetch.mockResolvedValue(refused);
    rateLimitedMessage.mockResolvedValue('Try again in 5 minutes.');
    await expect(refreshPrices()).resolves.toEqual({
      ok: false,
      message: 'Try again in 5 minutes.',
    });
    expect(rateLimitedMessage).toHaveBeenCalledWith(refused);
  });
});

describe('fetchPriceForDate', () => {
  beforeEach(() => vi.clearAllMocks());

  const lookup = () => fetchPriceForDate('AAPL', '2026-03-02', 'stocks', 'USD', 7);

  it('answers the price', async () => {
    authenticatedFetch.mockResolvedValue(
      Response.json({
        price: '180.5',
        currency: 'USD',
        converted_price: null,
        converted_currency: null,
      }),
    );
    await expect(lookup()).resolves.toEqual({
      price: { price: 180.5, currency: 'USD', convertedPrice: null, convertedCurrency: null },
      message: null,
    });
  });

  it('answers no price and no message when there is none for the date', async () => {
    authenticatedFetch.mockResolvedValue(Response.json(null));
    await expect(lookup()).resolves.toEqual({ price: null, message: null });
  });

  it('hands over the rate-limit message, so the form does not say the price was not found', async () => {
    const refused = Response.json({ code: 'rate_limited' }, { status: 429 });
    authenticatedFetch.mockResolvedValue(refused);
    rateLimitedMessage.mockResolvedValue('Try again in 1 minute.');
    await expect(lookup()).resolves.toEqual({ price: null, message: 'Try again in 1 minute.' });
    expect(rateLimitedMessage).toHaveBeenCalledWith(refused);
  });
});
