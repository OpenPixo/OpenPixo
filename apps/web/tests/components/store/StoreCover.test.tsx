// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { StoreCover } from '../../../src/components/store/StoreCover';

afterEach(cleanup);

const pack = (coverUrl: string) => ({ name: 'openpixo/pixel-dungeon-kit', kind: 'asset-pack' as const, coverUrl });
const state = (container: HTMLElement) => container.querySelector('[data-cover-state]')?.getAttribute('data-cover-state');

it('shows a cover once it loads and starts the next cover hidden', () => {
  const { container, rerender } = render(<StoreCover item={pack('/a.webp')} />);
  expect(state(container)).toBe('loading');
  fireEvent.load(container.querySelector('img')!);
  expect(state(container)).toBe('loaded');
  rerender(<StoreCover item={pack('/b.webp')} />);
  expect(state(container)).toBe('loading');
});

it('mounts the full pixel illustration only when the cover is missing or fails', () => {
  const { container, getByTestId } = render(<StoreCover item={pack('/pack.webp')} />);
  const background = getByTestId('store-cover-fallback');
  expect(background.style.getPropertyValue('--cover-a')).not.toBe('');
  expect(background.querySelectorAll('rect')).toHaveLength(0);
  fireEvent.error(container.querySelector('img')!);
  expect(background.querySelectorAll('rect').length).toBeGreaterThan(0);
});

it('shows a cover that finished loading from the cache before its load handler was attached', () => {
  const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
  const natural = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth');
  Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => true });
  Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 1280 });
  try {
    const { container } = render(<StoreCover item={pack('/cached.webp')} eager />);
    expect(state(container)).toBe('loaded');
  } finally {
    if (complete) Object.defineProperty(HTMLImageElement.prototype, 'complete', complete);
    if (natural) Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', natural);
  }
});
