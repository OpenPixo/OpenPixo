// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtStyle } from '@openpixo/contracts';
import { LookPicker, type LookPickerProps } from '../../src/components/new-game/LookPicker';
import { I18nProvider, tForLanguageTag } from '../../src/i18n';

const t = tForLanguageTag('en')!;
const looks = Array.from({ length: 12 }, (_, index) => ({
  id: `look-${index}`, title: `Look ${index}`, description: '', dimension: [index === 2 ? '3d' : '2d'], medium: [], previews: index === 0 ? ['a.webp'] : [], palette: ['#112233'],
})) as unknown as ArtStyle[];

function Host(props: Partial<LookPickerProps>) {
  const [picked, setPicked] = useState<string[]>([...(props.picked ?? [])]);
  const [direction, setDirection] = useState(props.direction ?? '');
  return (
    <I18nProvider initial="en">
      <LookPicker looks={looks} loading={false} failed={false} onRetry={vi.fn()} {...props} picked={picked} onPick={setPicked} direction={direction} onDirection={setDirection} />
    </I18nProvider>
  );
}
const tile = (name: string) => screen.getByRole('button', { name });
const pressed = (name: string) => tile(name).getAttribute('aria-pressed') === 'true';
const status = () => screen.getByTestId('look-status').textContent;

afterEach(cleanup);

describe('LookPicker', () => {
  it('starts on "decide in chat", so nothing has to be picked', () => {
    render(<Host />);
    expect(pressed(t('game.look.auto'))).toBe(true);
    expect(status()).toBe(t('game.look.none'));
  });

  it('says what one look and several looks lead to', () => {
    render(<Host />);
    fireEvent.click(tile('Look 1'));
    expect(pressed(t('game.look.auto'))).toBe(false);
    expect(status()).toBe(t('game.look.one', { look: 'Look 1' }));
    fireEvent.click(tile('Look 3'));
    expect(status()).toBe(t('game.look.many', { looks: 'Look 1 and Look 3' }));
  });

  it('answers a fourth pick in words instead of ignoring it, and makes room once one is taken off', () => {
    render(<Host picked={['look-0', 'look-1', 'look-2']} />);
    fireEvent.click(tile('Look 3'));
    expect(pressed('Look 3')).toBe(false);
    expect(status()).toBe(t('game.look.full', { max: '3' }));
    fireEvent.click(tile('Look 0'));
    fireEvent.click(tile('Look 3'));
    expect(pressed('Look 3')).toBe(true);
    expect(status()).not.toContain(t('game.look.full', { max: '3' }));
  });

  it('goes back to "decide in chat" in one click and keeps what was written', () => {
    render(<Host picked={['look-1']} direction="ink and gold" />);
    fireEvent.click(tile(t('game.look.auto')));
    expect(pressed('Look 1')).toBe(false);
    expect((screen.getByLabelText(t('game.look.describe')) as HTMLInputElement).value).toBe('ink and gold');
    expect(status()).toBe(t('game.look.described'));
  });

  it('takes a long description in a field that wraps, as one paragraph', () => {
    render(<Host />);
    const field = screen.getByLabelText(t('game.look.describe')) as HTMLTextAreaElement;
    expect(field.tagName).toBe('TEXTAREA');
    fireEvent.change(field, { target: { value: 'ink on paper\nwith one lamp' } });
    expect(field.value).toBe('ink on paper with one lamp');
    // Enter would leave a stray space and throw the caret to the end. Choosing a word from an input method still works.
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(field, { key: 'Enter', isComposing: true })).toBe(true);
  });

  it('folds the rest behind "show all" but never a picked one', () => {
    render(<Host picked={['look-11']} />);
    expect(tile('Look 11')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Look 10' })).toBeNull();
    fireEvent.click(tile(t('game.look.showAll', { count: '12' })));
    expect(tile('Look 10')).toBeTruthy();
    fireEvent.click(tile(t('game.look.showFewer')));
    expect(screen.queryByRole('button', { name: 'Look 10' })).toBeNull();
    expect(pressed('Look 11')).toBe(true);
  });

  it('mentions a look the game would not start with, without refusing it', () => {
    render(<Host startsIn="2d" />);
    fireEvent.click(tile('Look 2'));
    expect(pressed('Look 2')).toBe(true);
    expect(status()).toContain(t('game.look.is3d', { looks: 'Look 2' }));
  });

  it('offers a retry when the looks fail to load, and the words still work', () => {
    const onRetry = vi.fn();
    render(<Host looks={[]} failed onRetry={onRetry} />);
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: t('game.wizard.stylesRetry') }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect((screen.getByLabelText(t('game.look.describe')) as HTMLInputElement).disabled).toBe(false);
  });

  it('shows a larger picture of the look under the pointer, and none for a look without one', () => {
    vi.useFakeTimers();
    try {
      render(<Host />);
      fireEvent.pointerEnter(tile('Look 0'), { pointerType: 'mouse' });
      expect(screen.queryByTestId('look-preview')).toBeNull();
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByTestId('look-preview').querySelector('img')?.getAttribute('src')).toBe('/api/styles/look-0/previews/0');
      expect(screen.getByTestId('look-preview').textContent).toContain('Look 0');
      fireEvent.pointerEnter(tile('Look 1'), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.queryByTestId('look-preview')).toBeNull();
      expect(pressed('Look 0')).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  // Two makers scrolled on to the size of the game. A picture slid under the resting mouse, grew and covered it.
  it('stays small under a mouse that rests while the page is scrolled, until the mouse moves', () => {
    vi.useFakeTimers();
    try {
      render(<Host />);
      fireEvent.scroll(document);
      fireEvent.pointerEnter(tile('Look 0'), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.queryByTestId('look-preview')).toBeNull();
      fireEvent.pointerMove(tile('Look 0'), { pointerType: 'mouse' });
      act(() => vi.advanceTimersByTime(300));
      expect(screen.getByTestId('look-preview').textContent).toContain('Look 0');
    } finally { vi.useRealTimers(); }
  });

  it('falls back to the palette when a picture is broken', () => {
    render(<Host />);
    const picture = tile('Look 0').querySelector('img')!;
    expect(picture.getAttribute('src')).toBe('/api/styles/look-0/previews/0');
    fireEvent.error(picture);
    expect(tile('Look 0').querySelector('img')).toBeNull();
  });
});
