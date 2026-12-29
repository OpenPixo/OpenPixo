// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SoundLibraryAddResponse, SoundLibrarySearchResponse } from '@openpixo/contracts';
import { I18nProvider, type Locale } from '../../../src/i18n';
import { SoundLibrary } from '../../../src/components/generate/SoundLibrary';

const VOCABULARY: NonNullable<SoundLibrarySearchResponse['vocabulary']> = {
  music: {
    styles: [{ key: 'horror', en: 'Horror', zh: '恐怖' }],
    genres: [{ key: 'ambient', en: 'Ambient', zh: '氛围' }],
    moods: [{ key: 'tense', en: 'Tense', zh: '紧张' }],
  },
  sfx: {
    categories: [{ key: 'ui', en: 'Interface', zh: '界面' }, { key: 'ambience', en: 'Ambience', zh: '环境音' }],
    groups: [{ category: 'ui', key: 'click', en: 'Clicks and hovers', zh: '点击与悬停' }, { category: 'ambience', key: 'weather', en: 'Weather', zh: '天气' }],
    styles: [{ key: 'clean', en: 'Clean interface', zh: '简洁界面' }, { key: 'realistic', en: 'Realistic', zh: '写实' }],
    feels: [{ key: 'soft', en: 'Soft', zh: '柔和' }],
  },
};
const TAP = { id: 'ui-soft-tap', kind: 'sfx' as const, title: 'Soft Tap', titleZh: '轻触', style: 'clean', category: 'ui', group: 'click',
  feel: ['soft'], seconds: 0.5, loop: false, url: 'https://openpixo.example/assets/sfx/ui-soft-tap.mp3' };
const HORROR = { id: 'horror-the-house-remembers', kind: 'music' as const, title: 'The House Remembers', titleZh: '老宅记得', style: 'horror',
  genre: 'ambient', feel: ['tense'], bpm: 80, seconds: 180, loop: false, url: 'https://openpixo.example/assets/music/horror-the-house-remembers.mp3' };

let search: SoundLibrarySearchResponse;
let requests: Array<{ url: URL; body?: unknown }>;

beforeEach(() => {
  search = { signedIn: true, notice: null, message: null, total: 1, items: [HORROR], vocabulary: VOCABULARY, syncedAt: '2026-12-17T10:00:00.000Z' };
  requests = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    requests.push({ url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (url.pathname === '/api/sound-library') {
      const kind = url.searchParams.get('kind');
      return Response.json({ ...search, items: search.items.filter(item => !kind || item.kind === kind) });
    }
    if (url.pathname === '/api/sound-library/add') {
      return Response.json({ projectId: 'p1', signedIn: true, notice: null, message: null, termsNote: 'note',
        added: [{ id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', path: 'public/assets/audio/sfx/ui-soft-tap.mp3',
          record: 'public/assets/audio/sfx/sound-library.json', alreadyPresent: false, seconds: 0.5, loop: false }], failed: [] } satisfies SoundLibraryAddResponse);
    }
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function show(props: Partial<Parameters<typeof SoundLibrary>[0]> = {}, locale: Locale = 'en') {
  const onFilesChanged = vi.fn();
  const onOpenAccount = vi.fn();
  render(<I18nProvider initial={locale}><SoundLibrary projectId="p1" gameName="Poison Tea" onFilesChanged={onFilesChanged} onOpenAccount={onOpenAccount} {...props} /></I18nProvider>);
  return { onFilesChanged, onOpenAccount };
}
const searches = () => requests.filter(request => request.url.pathname === '/api/sound-library');

describe('the sound library on 生成', () => {
  it('lists music first and searches sound effects with the chosen filters', async () => {
    show();
    expect(await screen.findByText('The House Remembers')).toBeTruthy();
    expect(searches()[0]?.url.searchParams.get('kind')).toBe('music');
    search.items = [TAP];
    fireEvent.click(screen.getByRole('tab', { name: 'Sound effects' }));
    expect(await screen.findByText('Soft Tap')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'ui' } });
    fireEvent.change(screen.getByLabelText('Length'), { target: { value: 'short' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'tap' } });
    await waitFor(() => {
      const params = searches().at(-1)!.url.searchParams;
      expect(Object.fromEntries(params)).toMatchObject({ kind: 'sfx', category: 'ui', maxSeconds: '1', q: 'tap' });
    });
    // Each row says what it is in the user's words.
    expect(screen.getByText(/Interface · Clicks and hovers/u)).toBeTruthy();
  });

  it('shows titles and filter names in Chinese for a Chinese user', async () => {
    show({}, 'zh-CN');
    const row = (await screen.findByText('老宅记得')).closest('li')!;
    expect(within(row).getByText(/氛围 · 恐怖 · 紧张/u)).toBeTruthy();
    expect(screen.getByRole('tab', { name: '音效' })).toBeTruthy();
  });

  it('adds a sound to the picked game and says where it went', async () => {
    search.items = [TAP];
    const { onFilesChanged } = show();
    fireEvent.click(screen.getByRole('tab', { name: 'Sound effects' }));
    const row = (await screen.findByText('Soft Tap')).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: /Add to Poison Tea/u }));
    await waitFor(() => expect(onFilesChanged).toHaveBeenCalledWith('p1'));
    expect(requests.find(request => request.url.pathname === '/api/sound-library/add')?.body).toEqual({ projectId: 'p1', ids: ['ui-soft-tap'] });
    expect(within(row).getByText(/public\/assets\/audio\/sfx\/ui-soft-tap\.mp3/u)).toBeTruthy();
  });

  it('asks a signed-out user to sign in, and lets them still browse what is known', async () => {
    search = { ...search, signedIn: false, notice: 'signed-out', message: 'Sign in' };
    const { onOpenAccount } = show();
    expect(await screen.findByText('The House Remembers')).toBeTruthy();
    expect(screen.getByText(/Sign in to add free music and sound effects/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onOpenAccount).toHaveBeenCalled();
    const add = within(screen.getByText('The House Remembers').closest('li')!).getByRole('button', { name: /Add/u }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
  });

  it('needs a game to add to', async () => {
    show({ projectId: null, gameName: undefined });
    const row = (await screen.findByText('The House Remembers')).closest('li')!;
    expect((within(row).getByRole('button', { name: /Add/u }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Pick a game at the top/u)).toBeTruthy();
  });

  it('makes no promise about usage terms', async () => {
    show();
    await screen.findByText('The House Remembers');
    const note = screen.getByTestId('sound-library-terms');
    expect(note.textContent).toMatch(/not published usage terms/u);
    expect(note.textContent).not.toMatch(/commercial|royalty/iu);
  });
});
