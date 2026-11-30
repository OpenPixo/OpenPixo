// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoreCatalogItem } from '@openpixo/contracts';
import { I18nProvider } from '../../../src/i18n';
import type { Locale } from '../../../src/i18n/types';
import { StorePrice } from '../../../src/components/store/StorePrice';

afterEach(cleanup);

function price(pricing: StoreCatalogItem['pricing'], locale: Locale = 'en', size: 'md' | 'lg' = 'md') {
  return render(<I18nProvider initial={locale}><StorePrice item={{ pricing }} size={size} /></I18nProvider>).container;
}

describe('Workshop price for a free item', () => {
  it.each(['md', 'lg'] as const)('strikes the list price through beside "Free for a limited time" (%s)', size => {
    const container = price({ type: 'free', sku: 'workshop.otome', listCredits: 200 }, 'en', size);
    const struck = screen.getByTestId('store-list-price');
    expect(struck.tagName).toBe('S');
    expect(struck.textContent).toBe('200');
    expect(screen.getByText('Free for a limited time')).toBeTruthy();
    expect(screen.queryByText('Free')).toBeNull();
    expect(container.querySelector('[data-state="free"]')).toBeTruthy();
  });

  it('is read aloud as one phrase, not as a price to pay', () => {
    price({ type: 'free', sku: 'workshop.otome', listCredits: 200 });
    expect(screen.getByText('200 credits, free for a limited time')).toBeTruthy();
    expect(screen.getByTestId('store-list-price').getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByText('Free for a limited time').getAttribute('aria-hidden')).toBe('true');
  });

  it('says 限时免费 in Chinese', () => {
    price({ type: 'free', sku: 'workshop.otome', listCredits: 200 }, 'zh-CN');
    expect(screen.getByText('限时免费')).toBeTruthy();
    expect(screen.getByText('200 积分，限时免费')).toBeTruthy();
  });

  it('keeps the plain Free label when there is no list price', () => {
    price({ type: 'free', sku: 'workshop.free' });
    expect(screen.getByText('Free')).toBeTruthy();
    expect(screen.queryByTestId('store-list-price')).toBeNull();
    expect(screen.queryByText('Free for a limited time')).toBeNull();
  });
});
