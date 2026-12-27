import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CompositionChart as AforoChart } from '@/designs/aforo/slots/composition-chart';
import { compositionLead } from '@/designs/composition';
import { CompositionChart as TrazoChart } from '@/designs/trazo/slots/composition-chart';
import type { CompositionSegment } from '@/designs/types';
import en from '../../translations/en.json';
import es from '../../translations/es.json';

class Observer {
  observe() {}
  disconnect() {}
}
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
});
afterAll(() => vi.unstubAllGlobals());

const part = (
  kind: CompositionSegment['kind'],
  label: string,
  value: number,
  percentage: number,
): CompositionSegment => ({ key: label, kind, label, value, percentage });

const cash = part('cash', 'Cash', 700, 70);
const cards = part('liabilities', 'Cards', 300, 30);
const smallCash = part('cash', 'Cash', 250, 25);
const loan = part('liabilities', 'Cards', 750, 75);

describe('what a composition leads with', () => {
  it('is what is held, of two alike', () => {
    const even = part('liabilities', 'Cards', 700, 50);
    expect(compositionLead([even, cash]).segment).toBe(cash);
    expect(compositionLead([cash, even]).segment).toBe(cash);
  });
});

describe.each([
  ['aforo', AforoChart, 'longest stretch', 'tramo más largo'],
  ['trazo', TrazoChart, 'largest volume', 'volumen más grande'],
])('the sentence over the composition: %s', (_, Chart, english, spanish) => {
  const sentence = (locale: 'en' | 'es', ...segments: CompositionSegment[]) => {
    const { container } = render(
      <NextIntlClientProvider locale={locale} messages={{ en, es }[locale]} timeZone="UTC">
        <Chart title="Title" emptyLabel="Empty" segments={segments} cashProvenance={null} />
      </NextIntlClientProvider>,
    );
    // The name in bold is the sentence's own.
    return container.querySelector('strong')!.parentElement!.textContent!;
  };

  it('names what is held when it is the largest', () => {
    expect(sentence('en', cards, cash)).toBe(
      `The ${english} is Cash: 700, 70.00% of what you hold and owe.`,
    );
  });

  it('names a debt as a debt when that is the largest', () => {
    expect(sentence('en', smallCash, loan)).toBe(
      `The ${english} is a debt, Cards: −750, 75.00% of what you hold and owe.`,
    );
    expect(sentence('es', smallCash, loan)).toBe(
      `El ${spanish} es una deuda, Cards: −750, el 75,00% de lo que tenés y debés.`,
    );
  });

  it('never says everything is in a debt', () => {
    expect(sentence('en', loan)).toBe('The only thing here is a debt, Cards: −750.');
    expect(sentence('es', loan)).toBe('Lo único que hay es una deuda, Cards: −750.');
  });

  it('says everything is in the one thing held', () => {
    expect(sentence('en', cash)).toMatch(/ in Cash: 700\.$/);
  });
});
