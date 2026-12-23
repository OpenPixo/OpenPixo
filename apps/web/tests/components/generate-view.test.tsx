// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeRun } from '@openpixo/contracts';
import { I18nProvider } from '../../src/i18n';
import { GeneratePage } from '../../src/components/generate/GeneratePage';
import { GenerateView, type GenerateSection } from '../../src/components/generate/GenerateView';
import { resetStudioCacheForTests } from '../../src/components/studio/studio-cache';
import { resetOpenPixoAccountStoreForTests } from '../../src/hooks/useOpenPixoAccount';
import { forgetPaidRequestsForTests } from '../../src/hooks/usePaidRequest';

vi.mock('../../src/components/Model3dViewer', () => ({ Model3dViewer: () => <div>3D viewer</div> }));

const pricing = { longPromptTokens: 2000, longPromptCredits: 1, maxPromptTokens: 3000, extraReferenceCredits: 1 };
const imageService = { id: 'openpixo-image', surface: 'image', label: 'Image', credits: 4, priceVersion: 2, maxPromptChars: 12000,
  aspects: ['1:1'], styles: [], references: { min: 0, max: 0 }, pricing };
const QUOTE_ID = '0b7c1f9e-6a3d-4a8e-9f1b-2c3d4e5f6a7b';

function readyRun(overrides: Partial<RecipeRun> = {}): RecipeRun {
  return { id: 'run-1', projectId: 'p1', recipeId: 'image', recipeVersion: '0.1.0', surface: 'image', origin: 'user',
    inputs: { prompt: 'a slime', aspect: '1:1', transparent: false, name: 'a_slime' }, model: { provider: 'openpixo', id: 'openpixo-image' },
    status: 'ready', candidates: [{ id: 'c1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/data/recipe-runs/run-1/c1/primary.png', mime: 'image/png' }], checks: [] }],
    createdAt: 1_000, updatedAt: 1_000, ...overrides };
}

interface Api {
  reference?: { referenceImage: string | null; autoReference?: boolean };
  savedStyle?: Record<string, unknown>;
  mediaGate?: Promise<void>;
  uploadRefs?: string[];
  capabilities: Record<string, { configured: boolean; providers: string[] }>;
  signedIn: boolean;
  paused: boolean;
  runs: RecipeRun[];
  quote: () => Response;
  started: Array<Record<string, unknown>>;
  /** How the next starts fail, in order: `lost` reaches the daemon but its answer never arrives, `forgot` is a price the daemon no longer knows. */
  startFails: Array<'lost' | 'forgot'>;
  quoted: Array<Record<string, unknown>>;
  adopted: Array<Record<string, unknown>>;
  recipes: Array<Record<string, unknown>>;
  details: Record<string, Record<string, unknown>>;
  services?: Array<Record<string, unknown>>;
}
let api: Api;

beforeEach(() => {
  resetStudioCacheForTests();
  api = { capabilities: {}, signedIn: true, paused: false, runs: [], started: [], startFails: [], quoted: [], adopted: [], details: {},
    recipes: [{ id: 'image', title: 'Image', description: '', version: '0.1.0', surface: 'image', category: 'plain', engines: ['any'], requires: [] }],
    quote: () => Response.json({ paid: false, model: { provider: 'openai', id: 'gpt-image-1' }, count: 2 }) };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    switch (url.pathname) {
      case '/api/openpixo/account': return Response.json({ availability: 'available', signedIn: api.signedIn,
        user: api.signedIn ? { id: 'u1', email: 'dev@example.com', provider: 'email', displayName: 'Dev', avatarUrl: null } : null });
      case '/api/openpixo/credits': return Response.json({ available: 40, reserved: 0, subscription: null });
      case '/api/openpixo/cloud-media/services': return Response.json({ services: api.services ?? [imageService], generationPaused: api.paused });
      case '/api/media/capabilities': await api.mediaGate; return Response.json({ capabilities: api.capabilities });
      case '/api/projects/p1': return Response.json({ project: { id: 'p1' } });
      case '/api/projects/p1/engine': return Response.json({}, { status: 400 });
      case '/api/projects/p1/assets': return Response.json({ assets: [] });
      case '/api/projects/p1/files': return Response.json({ files: [{ name: 'art/hero.png', mtime: 1 }] });
      case '/api/projects/p1/art-style': return Response.json({ style: null, styleId: null, referenceImage: null, ...api.reference });
      case '/api/projects/p1/style-reference': {
        api.savedStyle = body;
        api.reference = { referenceImage: body!.path as string | null, autoReference: body!.autoReference === true };
        return Response.json({ style: null, styleId: null, ...api.reference });
      }
      case '/api/recipes': return Response.json(api.recipes);
      case '/api/styles': return Response.json({ styles: [{ id: 'pixel', title: 'Pixel', dimension: ['2d'], description: '', previews: ['/api/styles/pixel/previews/0'], palette: [] }] });
      case '/api/generate/quote': api.quoted.push(body!); return api.quote();
      case '/api/generate/references': return Response.json({ ref: api.uploadRefs?.shift() ?? 'references/abc.png', mime: 'image/png', size: 4 });
      case '/api/generate/runs':
        if (init?.method === 'POST') {
          api.started.push(body!);
          const fails = api.startFails.shift();
          if (fails === 'lost') throw new TypeError('Failed to fetch');
          if (fails === 'forgot') return Response.json({ error: { code: 'RECIPE_QUOTE_UNKNOWN', message: 'This price has expired or was never given.' } }, { status: 409 });
          const run = readyRun({ id: `run-${api.started.length + 1}`, createdAt: 2_000 + api.started.length, status: 'generating', candidates: [] });
          api.runs = [run, ...api.runs];
          return Response.json(run, { status: 202 });
        }
        return Response.json({ runs: api.runs });
      case '/api/generate/runs/run-1/adopt': {
        api.adopted.push(body!);
        const run = readyRun();
        run.candidates[0]!.adoptedPaths = ['assets/images/a_slime.png'];
        api.runs = [run];
        return Response.json(run);
      }
      default:
        const generated = api.runs.find(run => url.pathname === `/api/generate/runs/${run.id}`);
        if (generated) return Response.json(generated);
        if (url.pathname.startsWith('/api/recipes/')) {
          const detail = api.details[decodeURIComponent(url.pathname.slice('/api/recipes/'.length))];
          return detail ? Response.json(detail) : Response.json({}, { status: 404 });
        }
        return Response.json({}, { status: 404 });
    }
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); resetOpenPixoAccountStoreForTests(); forgetPaidRequestsForTests(); });

const GAMES = [{ id: 'p1', name: 'Slime Game' }, { id: 'p2', name: 'Space Game' }];
type ViewProps = Parameters<typeof GenerateView>[0];
/** The page holds which part is shown; here a little state stands in for it. */
function Harness(props: Omit<ViewProps, 'section' | 'onSection'> & { start?: GenerateSection }) {
  const [section, setSection] = useState<GenerateSection>(props.start ?? 'create');
  return <GenerateView {...props} section={section} onSection={setSection} />;
}
function show(props: Partial<Omit<ViewProps, 'section' | 'onSection'>> & { start?: GenerateSection } = {}, locale: 'en' | 'zh-CN' = 'en') {
  const onFilesChanged = vi.fn(async () => {});
  render(<I18nProvider initial={locale}><Harness projectId="p1" files={[{ name: 'art/hero.png' } as never]} games={GAMES}
    initialRecipeId={null} referencePaths={[]} referenceRequest={0} onOpenFile={vi.fn()} onFilesChanged={onFilesChanged}
    onOpenExtensions={vi.fn()} onOpenAccount={vi.fn()} {...props} /></I18nProvider>);
  return { onFilesChanged };
}
const box = () => within(screen.getByTestId('generate-box'));
const library = () => within(screen.getByTestId('generate-library'));
const section = () => screen.getByTestId('generate-view').dataset.section;
/** A preset's catalogue entry and its detail, the way the daemon serves them. */
function iconSet(overrides: Record<string, unknown> = {}) {
  const summary = { id: 'item-icon-set', title: 'Item icon set', description: 'Matching icons on one sheet', version: '0.1.0', surface: 'image', category: 'items',
    engines: ['any'], requires: ['t2i'], examples: [{ title: 'Potions', prompt: 'potions', after: 'examples/potions.webp' }], ...overrides };
  api.details['item-icon-set'] = { ...summary, manifest: { name: 'openpixo/item-icon-set', title: 'Item icon set', version: '0.1.0', pixo: { kind: 'recipe', recipe: {
    surface: 'image', engines: ['any'], generation: { count: { default: 1, max: 2 } },
    inputs: [
      { name: 'items', label: 'Items', type: 'text', required: true, placeholder: 'sword, shield' },
      { name: 'grid', label: 'Grid (columns x rows)', type: 'select', options: ['2x2', '3x3'], default: '3x3' },
      { name: 'setName', label: 'Set name', type: 'string', required: true },
    ] } } } };
  return summary;
}
async function describeAndGenerate(text = 'a green slime') {
  fireEvent.change(box().getByTestId('generate-text'), { target: { value: text } });
  await waitFor(() => expect(box().getByTestId('generate-submit')).toBeEnabled());
  await act(async () => { fireEvent.click(box().getByTestId('generate-submit')); });
}

describe('生成', () => {
  it('runs with an own tool at once, without a price', async () => {
    api.capabilities = { t2i: { configured: true, providers: ['openai'] } };
    api.quote = () => Response.json({ paid: false, selectionId: QUOTE_ID, model: { provider: 'openai', id: 'gpt-image-1' }, count: 2 });
    show();
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('Your own model may charge separately'));
    await describeAndGenerate();
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ projectId: 'p1', recipeId: 'image', count: 2, inputs: { prompt: 'a green slime', name: 'a_green_slime' } });
    expect(api.started[0]).not.toHaveProperty('quoteId');
    expect(api.started[0]).toEqual({ ...api.quoted[0], selectionId: QUOTE_ID });
  });

  it('spends a price at or below the button\'s number in the same click', async () => {
    api.quote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'openpixo-image' }, count: 2,
      credits: 8, available: 40, candidates: [{ credits: 4 }, { credits: 4 }], expiresAt: '2030-01-01T00:00:00.000Z', warnings: [] });
    show();
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 8 credits'));
    await describeAndGenerate();
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ recipeId: 'image', count: 2, quoteId: QUOTE_ID });
  });

  it('picks the shape, the size and how many from the pills, and prices the size', async () => {
    api.services = [{ ...imageService, aspects: ['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3', '21:9'], resolutions: ['1k', '2k', '4k'],
      pricing: { ...pricing, resolutionCredits: { '2k': 2, '4k': 5 } } }];
    api.quote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'openpixo-image' }, count: 8,
      credits: 48, available: 400, candidates: Array.from({ length: 8 }, () => ({ credits: 6 })), expiresAt: '2030-01-01T00:00:00.000Z', warnings: [] });
    show();
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 8 credits'));
    fireEvent.click(box().getByTestId('generate-size'));
    fireEvent.click(box().getByTestId('generate-aspect-16:9'));
    expect(box().getByTestId('generate-resolution-2k').textContent).toBe('2K+2');
    fireEvent.click(box().getByTestId('generate-resolution-2k'));
    expect(box().getByTestId('generate-size').textContent).toContain('16:9');
    expect(box().getByTestId('generate-size').textContent).toContain('2K');
    expect(box().getByTestId('generate-size-panel').textContent).toContain('2560 × 1440 px');
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 12 credits'));
    fireEvent.click(box().getByTestId('generate-count'));
    fireEvent.click(box().getByTestId('generate-count-8'));
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 48 credits'));
    await describeAndGenerate();
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ recipeId: 'image', count: 8, quoteId: QUOTE_ID, inputs: { aspect: '16:9', resolution: '2k' } });
  });

  it('greys out a shape or size credits cannot buy yet, and an own tool takes any', async () => {
    show();
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 8 credits'));
    fireEvent.click(box().getByTestId('generate-size'));
    expect(box().getByTestId('generate-aspect-1:1')).toBeEnabled();
    expect(box().getByTestId('generate-aspect-16:9')).toBeDisabled();
    expect(box().getByTestId('generate-resolution-2k')).toBeDisabled();
    cleanup();
    resetStudioCacheForTests();
    api.capabilities = { t2i: { configured: true, providers: ['openai'] } };
    show();
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('Your own model may charge separately'));
    fireEvent.click(box().getByTestId('generate-size'));
    expect(box().getByTestId('generate-aspect-21:9')).toBeEnabled();
    expect(box().getByTestId('generate-resolution-4k').textContent).toBe('4K');
  });

  it('never spends more than the button showed: a higher price stops and asks', async () => {
    api.quote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'openpixo-image' }, count: 2,
      credits: 10, available: 40, candidates: [{ credits: 5 }, { credits: 5 }], expiresAt: '2030-01-01T00:00:00.000Z', warnings: [] });
    show();
    await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 8 credits'));
    await describeAndGenerate();
    expect(await box().findByText('This one costs 10 credits.')).toBeTruthy();
    expect(api.started).toHaveLength(0);
    await act(async () => { fireEvent.click(box().getByTestId('generate-confirm')); });
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ quoteId: QUOTE_ID });
  });

  describe('when the answer to a paid start is lost', () => {
    const AGAIN = /you will not be charged twice/;
    const pressBox = async () => { await act(async () => { fireEvent.click(box().queryByTestId('generate-confirm') ?? box().getByTestId('generate-submit')); }); };
    /** Two presses at the most buy one order, whatever the box asks in between. */
    const pressUntilStarted = async (count: number) => { for (let press = 0; press < 2 && api.started.length < count; press += 1) await pressBox(); };
    /** Generates once at the button's own price; every price has its own number. */
    async function loseTheAnswer() {
      api.quote = () => Response.json({ paid: true, quoteId: `price-${api.quoted.length}`, model: { provider: 'openpixo', id: 'openpixo-image' }, count: 2,
        credits: 8, available: 40, candidates: [{ credits: 4 }, { credits: 4 }], expiresAt: '2030-01-01T00:00:00.000Z', warnings: [] });
      api.startFails = ['lost'];
      show();
      await waitFor(() => expect(box().getByTestId('generate-estimate').textContent).toBe('About 8 credits'));
      await describeAndGenerate();
      await waitFor(() => expect(api.started).toHaveLength(1));
      await waitFor(() => expect(screen.getByTestId('generate-box').dataset.busy).toBeUndefined());
    }

    it('pressing again is the same order, and the box says so', async () => {
      await loseTheAnswer();
      await pressUntilStarted(2);
      expect(api.started.map(body => body.quoteId)).toEqual(['price-1', 'price-1']);
    });

    it('says that a second press is not a second charge, and not that it failed', async () => {
      await loseTheAnswer();
      expect(box().getByText(AGAIN)).toBeTruthy();
      expect(box().queryByText(/Generation failed/)).toBeNull();
      // Backing out does not forget the order: the same request is offered under the same price.
      fireEvent.click(box().getByRole('button', { name: 'Cancel' }));
      expect(box().queryByText(AGAIN)).toBeNull();
      await pressBox();
      expect(box().getByText(AGAIN)).toBeTruthy();
      expect(api.quoted).toHaveLength(1);
      expect(api.started).toHaveLength(1);
    });

    it('other words are another order with a price of its own', async () => {
      await loseTheAnswer();
      await describeAndGenerate('a red slime');
      await waitFor(() => expect(api.started).toHaveLength(2));
      expect(api.started[1]).toMatchObject({ quoteId: 'price-2', inputs: { prompt: 'a red slime' } });
      expect(box().queryByText(AGAIN)).toBeNull();
    });

    it('sends the user to the results first when the daemon no longer knows the price', async () => {
      await loseTheAnswer();
      api.startFails = ['forgot'];
      await pressBox();
      expect(await box().findByText(/^An earlier press got no answer/)).toBeTruthy();
      expect(api.quoted).toHaveLength(1);
      expect(box().queryByTestId('generate-confirm')).toBeNull();
    });
  });

  it('stops on a short balance and offers credits', async () => {
    api.quote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'openpixo-image' }, count: 2,
      credits: 8, available: 3, candidates: [{ credits: 4 }, { credits: 4 }], expiresAt: '2030-01-01T00:00:00.000Z', warnings: [] });
    show();
    await describeAndGenerate();
    const notice = await box().findByTestId('credits-notice');
    expect(notice.textContent).toContain('This needs 8 credits and you have 3.');
    expect(box().getByRole('button', { name: 'Top up' })).toBeTruthy();
    expect(api.started).toHaveLength(0);
  });

  it('says how to get a tool when nothing can make it', async () => {
    api.quote = () => Response.json({ error: { code: 'RECIPE_NO_MODEL', message: 'No usable model' } }, { status: 409 });
    show();
    await describeAndGenerate();
    expect(await box().findByText('Nothing set up can make this yet.')).toBeTruthy();
    expect(box().getByRole('button', { name: 'Set up your own model' })).toBeTruthy();
  });

  it('reads only the visible game and provider data once on entry, then refreshes providers on focus', async () => {
    const idle: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run));
    api.paused = true;
    render(<I18nProvider initial="en"><GeneratePage routeProjectId="p1" games={GAMES} onOpenAccount={vi.fn()} onOpenExtensions={vi.fn()} /></I18nProvider>);
    window.localStorage.removeItem('pixo:generate:game');
    await box().findByText(/Cloud generation is paused/);
    await act(async () => { idle.splice(0).forEach(run => run()); });
    const requests = () => {
      const paths = vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url), 'http://localhost').pathname);
      const count = (path: string) => paths.filter(value => value === path).length;
      return {
        capabilities: count('/api/media/capabilities'),
        services: count('/api/openpixo/cloud-media/services'),
        files: count('/api/projects/p1/files'),
        project: count('/api/projects/p1'),
        engine: count('/api/projects/p1/engine'),
        assets: count('/api/projects/p1/assets'),
        characters: count('/api/projects/p1/characters'),
      };
    };
    const initial = { capabilities: 1, services: 1, files: 1, project: 1, engine: 1, assets: 1, characters: 0 };
    expect(requests()).toEqual(initial);
    api.paused = false;
    await act(async () => { fireEvent(window, new Event('focus')); });
    expect(requests()).toEqual({ ...initial, capabilities: 2, services: 2 });
  });

  it('notices when cloud generation opens again', async () => {
    api.paused = true;
    show();
    expect(await box().findByText(/Cloud generation is paused/)).toBeTruthy();
    api.paused = false;
    await act(async () => { fireEvent(window, new Event('focus')); });
    await waitFor(() => expect(box().queryByText(/Cloud generation is paused/)).toBeNull());
  });

  it('lists the agent\'s results with the user\'s, and saves one into the game from its detail', async () => {
    api.runs = [readyRun({ origin: 'agent' })];
    const { onFilesChanged } = show({ start: 'library' });
    const tile = await library().findByTestId('generate-tile');
    expect(within(library().getByTestId('generate-run')).getByText('AI')).toBeTruthy();
    fireEvent.click(tile);
    const detail = within(await screen.findByTestId('generate-detail'));
    expect(detail.getByTestId('generate-download').getAttribute('href')).toBe('/api/generate/runs/run-1/candidates/c1/files/0');
    expect(detail.getByTestId('generate-download').getAttribute('download')).toBe('a_slime.png');
    await act(async () => { fireEvent.click(detail.getByTestId('generate-save')); });
    await waitFor(() => expect(api.adopted).toEqual([{ projectId: 'p1', candidateIds: ['c1'] }]));
    expect(onFilesChanged).toHaveBeenCalledWith('p1');
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith('/api/projects/p1/assets?'))).toHaveLength(2);
    expect(await detail.findByRole('button', { name: 'assets/images/a_slime.png' })).toBeTruthy();
    fireEvent.click(detail.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('generate-detail')).toBeNull());
    expect(screen.getByTestId('generate-box')).toBeTruthy();
  });

  it.each([
    { locale: 'en', missing: 'Incomplete set', edges: 'Check edges',
      skipped: 'Cell 2 (key) is empty. Its icon file was skipped.', clipped: 'The icon in cell 3 (bell) touches the edge and may be clipped.' },
    { locale: 'zh-CN', missing: '图标缺失', edges: '检查边缘',
      skipped: '第 2 格（key）为空，已跳过该图标文件。', clipped: '第 3 格（bell）的图标贴近边缘，可能被裁切。' },
  ] as const)('flags missing and clipped icons on the affected results and explains what will be saved in $locale', async ({ locale, missing, edges, skipped, clipped }) => {
    api.recipes.push(iconSet());
    const run = readyRun({ recipeId: 'item-icon-set', inputs: { items: 'coin, key, bell', grid: '2x2', setName: 'items' } });
    const first = run.candidates[0]!;
    const edge = { check: 'icon-cell', ok: false, cell: 3, item: 'bell', issue: 'edge' as const, detail: 'Raw edge warning' };
    first.checks = [{ check: 'icon-cell', ok: false, cell: 2, item: 'key', issue: 'empty', detail: 'Raw skip warning' }, edge];
    first.stagedFiles.push(...['coin', 'bell'].map(name => ({ role: 'derived' as const, ref: `${name}.png`, mime: 'image/png' })));
    run.candidates.push({ ...first, id: 'c2', index: 1, checks: [edge] }, { ...first, id: 'c3', index: 2, checks: [] });
    api.runs = [run];
    show({ start: 'library' }, locale);
    const tiles = await library().findAllByTestId('generate-tile');
    expect(tiles[0]).toHaveTextContent(missing);
    expect(tiles[0]).toHaveAccessibleDescription(`${skipped} ${clipped}`);
    expect(tiles[1]).toHaveTextContent(edges);
    expect(tiles[1]).toHaveAccessibleDescription(clipped);
    expect(tiles[2]).not.toHaveAccessibleDescription();
    fireEvent.click(tiles[0]!);
    const detail = within(await screen.findByTestId('generate-detail'));
    expect(detail.getByText(skipped)).toBeVisible();
    expect(detail.getByText(clipped)).toBeVisible();
    expect(detail.queryByText(/Raw (skip|edge) warning/)).toBeNull();
    expect(detail.getByRole('heading', { level: 3 })).toHaveAccessibleDescription(`${skipped} ${clipped}`);
    expect(detail.getByTestId('generate-save')).toBeEnabled();
    expect(detail.getByTestId('generate-download')).toHaveAttribute('href', '/api/generate/runs/run-1/candidates/c1/files/0');
    expect(api.adopted).toHaveLength(0);
    fireEvent.click(detail.getAllByTestId('generate-sibling')[2]!);
    expect(detail.queryByText(skipped)).toBeNull();
    expect(detail.queryByText(clipped)).toBeNull();
  });

  it('warns that a ready batch is partial before a user retries the whole thing', async () => {
    const first = readyRun().candidates[0]!;
    api.runs = [readyRun({ candidates: [first, { ...first, id: 'c2', index: 1, stagedFiles: [], error: 'unavailable' }] })];
    show({ start: 'library' });
    const tiles = await library().findAllByTestId('generate-tile');
    expect(library().getByText(/1 of 2 results failed/)).toBeTruthy();
    fireEvent.click(tiles[0]!);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/1 of 2 results failed/)).toBeTruthy();
    expect(api.started).toEqual([]);
  });

  it('keeps the source sheet downloadable when all requested icons are empty', async () => {
    const run = readyRun({ recipeId: 'item-icon-set', inputs: { items: 'key, coin', grid: '2x2', setName: 'items' } });
    run.candidates[0]!.checks = ['key', 'coin'].map((item, i) => ({ check: 'icon-cell', ok: false, cell: i + 1, item, issue: 'empty' }));
    api.runs = [run];
    show();
    const recent = within(await screen.findByTestId('generate-recent'));
    fireEvent.click(recent.getByText('Incomplete set'));
    const detail = within(await screen.findByTestId('generate-detail'));
    expect(detail.getByText(/Cell 1 \(key\) is empty/)).toBeVisible();
    expect(detail.getByText(/Cell 2 \(coin\) is empty/)).toBeVisible();
    expect(detail.getByTestId('generate-download')).toHaveAttribute('href', '/api/generate/runs/run-1/candidates/c1/files/0');
  });

  it('puts a result\'s request back in the box with 改一下', async () => {
    api.runs = [readyRun({ recipeId: 'sound-effect', surface: 'audio', inputs: { prompt: 'coin pickup', duration: 2, name: 'coin_pickup' },
      candidates: [{ id: 'c1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/x/primary.mp3', mime: 'audio/mpeg' }], checks: [] }] })];
    show({ start: 'library' });
    fireEvent.click(await library().findByTestId('generate-tile'));
    fireEvent.click(await screen.findByTestId('generate-edit'));
    // 改一下 goes back to 创作, with the request in the box.
    expect(section()).toBe('create');
    expect((box().getByTestId('generate-text') as HTMLTextAreaElement).value).toBe('coin pickup');
    expect(box().getByRole('tab', { name: 'Sound effect', selected: true })).toBeTruthy();
  });

  it('sets a reusable game reference from the composer, independent of the subject picture', async () => {
    show({ referencePaths: ['art/hero.png'], referenceRequest: 1, files: [{ name: 'art/hero.png' }, { name: 'art/look.png' }] as never });
    const open = await box().findByRole('button', { name: 'Set style reference' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    const dialog = within(await screen.findByRole('dialog'));
    const options = await dialog.findByLabelText('No reference yet');
    await waitFor(() => expect(options).toBeEnabled());
    fireEvent.click(dialog.getByRole('button', { name: 'art/look.png' }));
    expect(options).toHaveValue('art/look.png');
    const reuse = dialog.getByRole('checkbox', { name: 'Automatically reuse this image for game art' });
    expect(reuse).not.toBeChecked();
    fireEvent.click(reuse);
    fireEvent.click(dialog.getByRole('button', { name: 'Use as reference' }));
    await waitFor(() => expect(api.savedStyle).toEqual({ path: 'art/look.png', autoReference: true }));
    await waitFor(() => expect(box().getByRole('checkbox', { name: 'Use game style reference', hidden: true })).toBeChecked());
  });

  it('prices the style alongside the subject, and skips it for just one generation', async () => {
    api.reference = { referenceImage: 'art/look.png', autoReference: true };
    api.services = [imageService, { ...imageService, id: 'openpixo-image-edit', credits: 6, references: { min: 1, max: 4 } }];
    show({ referencePaths: ['art/hero.png'], referenceRequest: 1 });
    const toggle = await box().findByRole('checkbox', { name: 'Use game style reference' });
    expect(toggle).toBeChecked();
    await waitFor(() => expect(box().getByTestId('generate-submit')).toHaveTextContent('14'));
    fireEvent.click(toggle);
    await describeAndGenerate();
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.quoted[0]).toMatchObject({ projectId: 'p1', noReference: true, inputs: { reference: 'art/hero.png' } });
    expect(api.started[0]).toEqual(api.quoted[0]);
    expect(toggle).toBeChecked();
    api.quote = () => Response.json({ paid: false, selectionId: QUOTE_ID, model: {}, count: 2, styleReference: 'art/look.png' });
    await describeAndGenerate();
    expect(await box().findByText(/art\/look\.png/)).toBeTruthy();
    expect(api.started).toHaveLength(1);
    fireEvent.click(box().getByTestId('generate-confirm'));
    await waitFor(() => expect(api.started).toHaveLength(2));
    expect(api.started[1]).not.toHaveProperty('noReference');
    expect(api.started[1]!.inputs).not.toHaveProperty('reference2');
    expect(api.started[1]).toEqual({ ...api.quoted[1], selectionId: QUOTE_ID });
  });

  it('uses an image preset with its game style reference and pauses if the reference changed before pricing', async () => {
    api.reference = { referenceImage: 'art/look.png', autoReference: true };
    api.recipes.push(iconSet());
    api.quote = () => Response.json({ paid: false, model: {}, count: 1, styleReference: 'art/new.png' });
    show();
    fireEvent.click(await screen.findByTestId('generate-preset'));
    await box().findByRole('checkbox', { name: 'Use game style reference' });
    await describeAndGenerate('fish, herb');
    await waitFor(() => expect(api.quoted[0]?.recipeId).toBe('item-icon-set'));
    expect(await box().findByText(/style reference changed/i)).toBeTruthy();
    expect(api.started).toHaveLength(0);
  });

  it('takes "generate from" pictures as references', async () => {
    show({ referencePaths: ['art/hero.png'], referenceRequest: 1 });
    expect((await box().findByRole('checkbox', { name: /art\/hero\.png/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('leaves another game\'s pictures out when 再来一次 or 改一下 runs a result again with no game', async () => {
    api.capabilities = { t2i: { configured: true, providers: ['openai'] }, i2i: { configured: true, providers: ['openai'] } };
    api.runs = [readyRun({ projectId: 'p2', inputs: { prompt: 'a slime', aspect: '1:1', transparent: false, name: 'a_slime', reference: 'assets/hero.png' } })];
    show({ projectId: null, files: [], start: 'library' });
    fireEvent.click(await library().findByTestId('generate-tile'));
    await act(async () => { fireEvent.click(await screen.findByTestId('generate-again')); });
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ projectId: null, inputs: { prompt: 'a slime' } });
    expect(api.started[0]!.inputs).not.toHaveProperty('reference');

    fireEvent.click(await library().findByTestId('generate-tile'));
    fireEvent.click(await screen.findByTestId('generate-edit'));
    expect((box().getByTestId('generate-text') as HTMLTextAreaElement).value).toBe('a slime');
    expect(box().queryByRole('checkbox', { name: /hero\.png/ })).toBeNull();
  });

  it('keeps a result\'s own pictures when it is run again in the game it was made for', async () => {
    api.runs = [readyRun({ inputs: { prompt: 'a slime', aspect: '1:1', transparent: false, name: 'a_slime', reference: 'art/hero.png' } })];
    show({ start: 'library' });
    fireEvent.click(await library().findByTestId('generate-tile'));
    fireEvent.click(await screen.findByTestId('generate-edit'));
    expect((await box().findByRole('checkbox', { name: /art\/hero\.png/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('picks a reference from the game\'s pictures panel, which then closes on Esc', async () => {
    show();
    expect(box().queryByRole('checkbox', { name: /art\/hero\.png/ })).toBeNull();
    fireEvent.click(box().getByTestId('generate-add-reference'));
    const panel = within(await screen.findByTestId('generate-reference-panel'));
    fireEvent.click(panel.getByRole('checkbox', { name: /art\/hero\.png/ }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('generate-reference-panel')).toBeNull());
    expect((box().getByRole('checkbox', { name: /art\/hero\.png/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('makes art with no game from an uploaded picture', async () => {
    api.capabilities = { t2i: { configured: true, providers: ['openai'] }, i2i: { configured: true, providers: ['openai'] } };
    show({ projectId: null, files: [] });
    expect(box().queryByText('No pictures in this project yet.')).toBeNull();
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'hero.png', { type: 'image/png' });
    await act(async () => { fireEvent.change(box().getByTestId('generate-upload-input'), { target: { files: [file] } }); });
    expect((await box().findByRole('checkbox', { name: /hero\.png/ }) as HTMLInputElement).checked).toBe(true);
    await describeAndGenerate();
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.quoted[0]).toMatchObject({ projectId: null });
    expect(api.started[0]).toMatchObject({ projectId: null, inputs: { reference: 'references/abc.png' } });
  });

  it('keeps every distinct picture in one multi-file selection, in order', async () => {
    show({ projectId: null });
    api.uploadRefs = ['references/a.png', 'references/b.png', 'references/a.png'];
    const files = ['a', 'b', 'a'].map(name => new File([name], name + '.png', { type: 'image/png' }));
    await act(async () => { fireEvent.change(box().getByTestId('generate-upload-input'), { target: { files } }); });
    await describeAndGenerate();
    expect(api.quoted[0]?.inputs).toMatchObject({ reference: 'references/a.png', reference2: 'references/b.png' });
    expect(api.quoted[0]?.inputs).not.toHaveProperty('reference3');
  });

  it('lets go of an uploaded picture\'s preview when it is uploaded again and when the page closes, even in strict mode', async () => {
    const made: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: () => { const url = `blob:preview-${made.length + 1}`; made.push(url); return url; },
      revokeObjectURL: (url: string) => { revoked.push(url); },
    }));
    const { unmount } = render(<StrictMode><I18nProvider initial="en"><Harness projectId={null} files={[]} games={GAMES}
      initialRecipeId={null} referencePaths={[]} referenceRequest={0} onOpenFile={vi.fn()} onFilesChanged={vi.fn()}
      onOpenExtensions={vi.fn()} onOpenAccount={vi.fn()} /></I18nProvider></StrictMode>);
    const upload = () => act(async () => {
      fireEvent.change(box().getByTestId('generate-upload-input'), { target: { files: [new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'hero.png', { type: 'image/png' })] } });
    });
    await upload();
    await box().findByRole('checkbox', { name: /hero\.png/ });
    await act(async () => { await Promise.resolve(); });
    expect(revoked).toEqual([]);
    // The same picture again is the same reference: one preview is kept, the other let go.
    await upload();
    await waitFor(() => expect(made).toHaveLength(2));
    await waitFor(() => expect(revoked).toHaveLength(1));
    expect(box().getAllByRole('checkbox', { name: /hero.png/ })).toHaveLength(1);
    await describeAndGenerate();
    expect(api.quoted[0]?.inputs).not.toHaveProperty('reference2');
    unmount();
    await act(async () => { await Promise.resolve(); });
    expect([...revoked].sort()).toEqual(['blob:preview-1', 'blob:preview-2']);
  });

  it('saves a no-game result into the game picked in its detail, and names each run\'s game', async () => {
    api.runs = [readyRun({ projectId: null })];
    const { onFilesChanged } = show({ projectId: null, files: [], start: 'library' });
    expect(await within(await library().findByTestId('generate-run')).findByText('No game')).toBeTruthy();
    fireEvent.click(await library().findByTestId('generate-tile'));
    const detail = within(await screen.findByTestId('generate-detail'));
    fireEvent.change(detail.getByTestId('generate-save-game'), { target: { value: 'p2' } });
    await act(async () => { fireEvent.click(detail.getByTestId('generate-save')); });
    await waitFor(() => expect(api.adopted).toEqual([{ projectId: 'p2', candidateIds: ['c1'] }]));
    expect(onFilesChanged).toHaveBeenCalledWith('p2');
  });

  it('shows presets as pictures: any-engine ones with no game, never code or the box\'s own kinds', async () => {
    api.recipes = [...api.recipes, iconSet(),
      { id: 'godot-only', title: 'Godot tiles', description: '', version: '0.1.0', surface: 'image', category: 'tiles', engines: ['godot'], requires: [] },
      { id: 'feature-inventory', title: 'Inventory', description: '', version: '0.1.0', surface: 'code', category: 'feature', engines: ['any'], requires: [] }];
    show({ projectId: null, files: [] });
    const cards = await screen.findAllByTestId('generate-preset');
    expect(cards.map(card => card.getAttribute('data-recipe-id'))).toEqual(['item-icon-set']);
    expect(cards[0]!.querySelector('img')?.getAttribute('src')).toBe('/api/recipes/item-icon-set/examples/0/after');
    // With no tool of the user's own, the card says what one costs in credits.
    await waitFor(() => expect(cards[0]!.textContent).toContain('From 4 credits'));
  });

  it('puts a preset in the box as a tag: the description fills its text, its settings become pills', async () => {
    api.capabilities = { t2i: { configured: true, providers: ['openai'] } };
    api.recipes = [...api.recipes, iconSet()];
    show({ projectId: null, files: [] });
    const card = await screen.findByTestId('generate-preset');
    // An own tool may charge separately.
    await waitFor(() => expect(card.textContent).toContain('Own tool'));
    fireEvent.click(card);
    const tag = await box().findByTestId('generate-tag');
    // 做同款: the example's words fill an empty box.
    expect((box().getByTestId('generate-text') as HTMLTextAreaElement).value).toBe('potions');
    expect(tag.textContent).toContain('Item icon set');
    expect(box().getByText(/This version has not been verified end to end/)).toBeTruthy();
    // No dialog: the box is where the request is made.
    expect(screen.queryByRole('dialog')).toBeNull();
    const text = await box().findByPlaceholderText('sword, shield') as HTMLTextAreaElement;
    expect(document.activeElement).toBe(text);
    expect(box().getAllByTestId('generate-setting').map(pill => pill.getAttribute('data-field'))).toEqual(['grid']);
    fireEvent.change(within(box().getByTestId('generate-setting')).getByRole('combobox'), { target: { value: '2x2' } });
    await describeAndGenerate('potion, sword');
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ recipeId: 'item-icon-set', count: 1, projectId: null,
      inputs: { items: 'potion, sword', grid: '2x2', setName: 'potion_sword' } });
    // Taking the tag off goes back to plain images, keeping the words.
    fireEvent.click(box().getByTestId('generate-tag-remove'));
    expect(box().queryByTestId('generate-tag')).toBeNull();
    expect(box().queryByText(/This version has not been verified end to end/)).toBeNull();
    expect((box().getByTestId('generate-text') as HTMLTextAreaElement).value).toBe('potion, sword');
  });

  it('waits for capabilities before pricing Full form and offers top-up for a short batch', async () => {
    let release!: () => void;
    api.mediaGate = new Promise<void>(resolve => { release = resolve; });
    const id = 'special';
    api.details[id] = { id, title: 'Special', description: 'Test', surface: 'image', requires: [],
      manifest: { pixo: { kind: 'recipe', recipe: { surface: 'image', inputs: [], generation: { count: { default: 2, max: 4 } } } } } };
    api.quote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'special' }, count: 2, credits: 10, available: 6 });
    const onOpenAccount = vi.fn();
    show({ initialRecipeId: id, onOpenAccount });
    const drawer = within(await screen.findByTestId('generate-preset-drawer'));
    const generate = await drawer.findByRole('button', { name: 'Generate' });
    expect(generate).toBeDisabled();
    await act(async () => release());
    await waitFor(() => expect(generate).toBeEnabled());
    fireEvent.click(generate);
    fireEvent.click(await drawer.findByRole('button', { name: 'Top up' }));
    expect(onOpenAccount).toHaveBeenCalledOnce();
    expect(api.started).toEqual([]);
  });

  it.each([['p1', 'image', 't2i'], [null, 'audio', 'sfx']] as const)('prices the Full form with credits alone (%s, %s)', async (projectId, surface, capability) => {
    const id = 'special';
    api.details[id] = { id, title: 'Special', description: 'Test', surface, requires: [capability],
      manifest: { pixo: { kind: 'recipe', recipe: { surface, inputs: [], generation: { count: { default: 1, max: 4 } } } } } };
    api.quote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'special' }, count: 1, credits: 5, available: 10 });
    show({ projectId, initialRecipeId: id });
    const drawer = within(await screen.findByTestId('generate-preset-drawer'));
    await waitFor(() => expect(drawer.getByRole('button', { name: 'Generate' })).toBeEnabled());
    fireEvent.click(drawer.getByRole('button', { name: 'Generate' }));
    const confirm = await drawer.findByRole('button', { name: 'Generate for 5 credits' });
    expect(api.started).toEqual([]);
    fireEvent.click(confirm);
    await waitFor(() => expect(api.started).toEqual([{ ...api.quoted[0], quoteId: QUOTE_ID }]));
    expect(api.quoted[0]).toMatchObject({ projectId, recipeId: id, count: 1 });
  });

  it('quotes a character preset with the game style, then confirms only the unchanged request', async () => {
    api.reference = { referenceImage: 'art/look.png', autoReference: true };
    const summary = { id: 'character-turnaround', title: 'Character turnaround', description: 'A character sheet',
      version: '1.0.0', surface: 'image', category: 'character', engines: ['any'], requires: ['i2i'], needsGame: true };
    api.recipes.push(summary);
    api.details[summary.id] = { ...summary, manifest: { pixo: { kind: 'recipe', recipe: {
      surface: 'image', models: { requires: ['i2i'] }, generation: { count: { default: 1, max: 2 } },
      inputs: [{ name: 'picture', label: 'Picture', type: 'image-ref', required: true }],
    } } } };
    api.quote = () => Response.json({ paid: true, quoteId: `price-${api.quoted.length}`, model: {}, count: 1,
      credits: 6 * api.quoted.length, available: 40, styleReference: 'art/look.png' });
    show();
    fireEvent.click(await screen.findByTestId('generate-preset'));
    const drawer = within(await screen.findByTestId('generate-preset-drawer'));
    expect(await drawer.findByRole('checkbox', { name: 'Use game style reference' })).toBeChecked();
    fireEvent.change(drawer.getByRole('combobox'), { target: { value: 'art/hero.png' } });
    const generate = () => drawer.getByRole('button', { name: 'Generate' });
    await waitFor(() => expect(generate()).toBeEnabled());
    fireEvent.click(generate());
    expect(await drawer.findByRole('button', { name: 'Generate for 6 credits' })).toBeEnabled();
    expect(api.started).toEqual([]);
    fireEvent.change(drawer.getByRole('spinbutton'), { target: { value: '2' } });
    expect(generate()).toBeEnabled();
    fireEvent.click(generate());
    const confirm = await drawer.findByRole('button', { name: 'Generate for 12 credits' });
    expect(api.started).toEqual([]);
    expect(api.quoted[1]).toEqual({ projectId: 'p1', recipeId: summary.id, count: 2, inputs: { picture: 'art/hero.png' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.started).toEqual([{ ...api.quoted[1], quoteId: 'price-2' }]));
  });

  it('opens a preset that needs a character in its own form instead', async () => {
    api.recipes = [...api.recipes,
      { id: 'sprite-walk-8dir', title: '8-direction walk', description: '', version: '0.1.0', surface: 'image', category: 'sprites', engines: ['any'], requires: [], needsGame: true }];
    show();
    fireEvent.click(await screen.findByTestId('generate-preset'));
    expect(within(await screen.findByRole('dialog')).getByTestId('generate-preset-drawer')).toBeTruthy();
    expect(box().queryByTestId('generate-tag')).toBeNull();
  });

  it('is a home: the headline, the box, presets and styles; a new result shows under the same box', async () => {
    api.capabilities = { t2i: { configured: true, providers: ['openai'] }, sfx: { configured: true, providers: ['x'] } };
    api.recipes = [...api.recipes, iconSet()];
    show({ projectId: null, files: [] });
    expect(await screen.findByRole('heading', { name: 'Turn ideas into game assets' })).toBeTruthy();
    expect(screen.queryByTestId('generate-recent')).toBeNull();
    // Presets and styles fill the page; the kinds are the box's own tabs.
    expect(screen.getByTestId('generate-presets')).toBeTruthy();
    expect(screen.queryByTestId('generate-features')).toBeNull();
    fireEvent.click(box().getByRole('tab', { name: 'Audio' }));
    expect(box().getByRole('tab', { name: 'Sound effect', selected: true })).toBeTruthy();
    const textBox = box().getByTestId('generate-text');
    await describeAndGenerate('coin');
    expect(await screen.findByTestId('generate-recent')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Turn ideas into game assets' })).toBeTruthy();
    expect(box().getByTestId('generate-text')).toBe(textBox);
    fireEvent.click(screen.getByTestId('generate-recent-all'));
    expect(section()).toBe('library');
  });

  it('says when nothing has been made yet, and goes back to the box', async () => {
    show({ start: 'library' });
    fireEvent.click(await library().findByRole('button', { name: 'Start creating' }));
    expect(section()).toBe('create');
  });

  it('puts a preset from the box’s 预设 panel in the box, only those of the picked kind', async () => {
    api.recipes = [...api.recipes, iconSet(),
      { id: 'bgm-loop', title: 'Music loop', description: '', version: '0.1.0', surface: 'audio', category: 'audio', engines: ['any'], requires: [] }];
    show({ projectId: null, files: [] });
    fireEvent.click(await box().findByRole('button', { name: 'Presets' }));
    fireEvent.click(box().getByTestId('generate-presets-tile'));
    const panel = within(box().getByTestId('generate-preset-panel'));
    expect(panel.getAllByTestId('generate-preset').map(card => card.getAttribute('data-recipe-id'))).toEqual(['item-icon-set']);
    fireEvent.click(panel.getByTestId('generate-preset'));
    expect(await box().findByTestId('generate-tag')).toBeTruthy();
    expect(box().queryByTestId('generate-preset-panel')).toBeNull();
  });

  it('puts a style picked from the page into the box', async () => {
    api.capabilities = { t2i: { configured: true, providers: ['openai'] } };
    show({ projectId: null, files: [] });
    fireEvent.click(await screen.findByTestId('generate-style-card'));
    expect(screen.getByTestId('generate-style-card').getAttribute('aria-pressed')).toBe('true');
    await describeAndGenerate('a slime');
    await waitFor(() => expect(api.started).toHaveLength(1));
    expect(api.started[0]).toMatchObject({ recipeId: 'image', styleId: 'pixel' });
  });

  it('flips between a run’s results inside the result dialog, and groups 我的作品 by day', async () => {
    const second = { id: 'c2', index: 1, stagedFiles: [{ role: 'primary' as const, ref: 'C:/data/recipe-runs/run-1/c2/primary.png', mime: 'image/png' }], checks: [] };
    const run = readyRun({ createdAt: Date.now() });
    run.candidates.push(second);
    api.runs = [run];
    show({ start: 'library' });
    expect(await library().findByRole('region', { name: 'Today' })).toBeTruthy();
    fireEvent.click((await library().findAllByTestId('generate-tile'))[0]!);
    const detail = within(await screen.findByTestId('generate-detail'));
    expect(detail.getByTestId('generate-download').getAttribute('href')).toContain('/candidates/c1/');
    fireEvent.click(detail.getAllByTestId('generate-sibling')[1]!);
    await waitFor(() => expect(within(screen.getByTestId('generate-detail')).getByTestId('generate-download').getAttribute('href')).toContain('/candidates/c2/'));
  });

  it('uses the shared image viewer tools in ResultDetail and supports Send to chat from the lightbox', async () => {
    api.runs = [readyRun()];
    const onSendToChat = vi.fn();
    show({ start: 'library', onSendToChat });
    fireEvent.click(await library().findByTestId('generate-tile'));
    const detail = within(await screen.findByTestId('generate-detail'));
    expect(detail.getByTestId('image-viewer-viewport')).toBeTruthy();
    expect(detail.getByTestId('image-viewer-measure')).toBeTruthy();
    expect(detail.getByTestId('image-viewer-channels')).toBeTruthy();
    expect(detail.getByTestId('image-viewer-flip-h')).toBeTruthy();
    expect(detail.getByTestId('image-viewer-rotate-cw')).toBeTruthy();

    fireEvent.click(detail.getByTestId('image-viewer-expand'));
    const lightbox = within(await screen.findByTestId('generate-image-lightbox'));
    fireEvent.change(lightbox.getByTestId('image-lightbox-send-input'), {
      target: { value: 'Add a glowing outline' },
    });
    await act(async () => {
      fireEvent.submit(lightbox.getByTestId('image-lightbox-send-form'));
    });
    await waitFor(() => expect(onSendToChat).toHaveBeenCalledWith('p1', 'assets/images/a_slime.png', 'Add a glowing outline'));
  });
});
