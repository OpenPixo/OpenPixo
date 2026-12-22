// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { PluginManifestSchema, type ArtStyle, type RecipeDetail, type RecipeRun } from '@openpixo/contracts';
import { RecipeRunner } from '../../src/components/studio/RecipeRunner';
import { GameSetupWizard } from '../../src/components/new-game/GameSetupWizard';
import { emptyDraft, wizardSteps } from '../../src/components/new-game/wizard-state';
import { useArtStyles } from '../../src/components/studio/useArtStyles';
import { resetStudioCacheForTests } from '../../src/components/studio/studio-cache';
import { I18nProvider } from '../../src/i18n';

const pixelStyle: ArtStyle = {
  id: 'pixel-16', title: '16-bit pixel', description: 'Crisp pixel sprites with a compact palette.',
  dimension: ['2d'], medium: ['pixel'], prompt: 'Crisp pixel art.', negativePrompt: 'Blurred edges.',
  palette: ['#182840', '#e9c46a'], previews: [], license: 'Apache-2.0',
};

function imageRecipe(): RecipeDetail {
  return {
    id: 'good', title: 'Fox sprites', description: 'A game asset recipe', version: '1.0.0',
    surface: 'image', category: 'character', engines: ['any'], requires: [],
    manifest: PluginManifestSchema.parse({
      specVersion: '1.0.0', name: 'test/good', title: 'Fox sprites', version: '1.0.0',
      pixo: { kind: 'recipe', recipe: {
        surface: 'image', category: 'character', engines: ['any'], inputs: [], prompt: 'fox',
        models: { requires: ['t2i'], recommended: ['image-model'] },
        generation: { count: { default: 1, max: 4 } }, output: { dir: 'art', name: 'fox' },
      } },
    }),
  };
}

function codeRecipe(): RecipeDetail {
  return {
    id: 'code', title: 'Save games', description: 'Add local saves', version: '1.0.0',
    surface: 'code', category: 'feature', engines: ['any'], requires: [],
    manifest: PluginManifestSchema.parse({
      specVersion: '1.0.0', name: 'test/code', version: '1.0.0',
      pixo: { kind: 'recipe', recipe: { surface: 'code', category: 'feature', inputs: [] },
        useCase: { query: 'Add saves' } },
    }),
  };
}

function readyRun(): RecipeRun {
  return {
    id: 'run-1', projectId: 'game', recipeId: 'good', recipeVersion: '1.0.0', inputs: {},
    model: { provider: 'test', id: 'image-model' }, status: 'ready', createdAt: 1, updatedAt: 2,
    candidates: [],
  };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
}

function mockStyleApi(initialStyle: ArtStyle | null = null, referenceImage: string | null = null, autoReference = false) {
  let projectStyle = initialStyle;
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/styles') return json({ styles: [pixelStyle] });
    if (url === '/api/recipes' || url === '/api/projects/game/characters') return json([]);
    if (url === '/api/media/capabilities') return json({ capabilities: { t2i: { configured: true, providers: ['test'] } } });
    if (url === '/api/projects/game/art-style') {
      if (init?.method === 'PUT') {
        const { styleId } = JSON.parse(String(init.body)) as { styleId: string | null };
        projectStyle = styleId === pixelStyle.id ? pixelStyle : null;
      }
      return json({ styleId: projectStyle?.id ?? null, style: projectStyle, referenceImage, autoReference });
    }
    if (url === '/api/generate/quote') return json({ paid: false, model: { provider: 'test', id: 'image-model' }, count: 1,
      ...(autoReference && !JSON.parse(String(init?.body)).noReference ? { styleReference: referenceImage } : {}) });
    if (url === '/api/generate/runs' && init?.method === 'POST') return json(readyRun());
    throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Generate folds optional sections; open one by its summary (title, then current value). */
async function openSection(title: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${title} `), expanded: false }));
}

function renderRecipe(detail = imageRecipe(), locale: 'en' | 'zh-CN' = 'en') {
  const onBrowseStyles = vi.fn();
  render(<I18nProvider initial={locale}><RecipeRunner
    projectId="game" detail={detail} files={[]} characters={[]} referencePaths={[]}
    onUnavailable={vi.fn()} onAdopted={vi.fn(async () => {})} onOpenFile={vi.fn()}
    onOpenExtensions={vi.fn()} onBrowseStyles={onBrowseStyles}
  /></I18nProvider>);
  return { onBrowseStyles };
}

beforeEach(resetStudioCacheForTests);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Studio art styles', () => {
  it('opens game setup with the installed styles already shown in Studio, only in the same language', async () => {
    const fetchMock = mockStyleApi();
    const studio = renderHook(() => useArtStyles(null), {
      wrapper: ({ children }) => <I18nProvider initial="en">{children}</I18nProvider>,
    });
    await waitFor(() => expect(studio.result.current.styles).toEqual([pixelStyle]));
    studio.unmount();

    function openWizard(locale: 'en' | 'zh-CN') {
      return render(<I18nProvider initial={locale}><GameSetupWizard title="Setup" context={{ mode: 'create' }}
        steps={wizardSteps('create')} step="art" draft={emptyDraft()} onDraftChange={vi.fn()} onStepChange={vi.fn()}
        references={[]} onReferencesChange={vi.fn()} summary={{}} finishLabel="Create" finishBusyLabel="Creating"
        busy={false} onFinish={vi.fn()} closing={false} onRequestClose={vi.fn()} onClosed={vi.fn()} />
      </I18nProvider>);
    }
    const english = openWizard('en');
    expect(screen.getByRole('radio', { name: pixelStyle.title })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    english.unmount();
    fetchMock.mockResolvedValueOnce(json({ styles: [{ ...pixelStyle, title: '像素画' }] }));
    openWizard('zh-CN');
    expect(screen.queryByRole('radio', { name: pixelStyle.title })).toBeNull();
    expect(await screen.findByRole('radio', { name: '像素画' })).toBeEnabled();
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('Accept-Language')).toBe('zh-CN');
  });

  it('shows styles while a game reference is still loading and never reuses that reference in another game', async () => {
    let finish!: (response: Response) => void;
    const game = new Promise<Response>(resolve => { finish = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/styles') return json({ styles: [pixelStyle] });
      if (url === '/api/projects/game/art-style') return game;
      return json({ styleId: null, style: null, referenceImage: null });
    }));
    const studio = renderHook(id => useArtStyles(id), {
      initialProps: 'game',
      wrapper: ({ children }) => <I18nProvider initial="en">{children}</I18nProvider>,
    });
    await waitFor(() => expect(studio.result.current.styles).toEqual([pixelStyle]));
    expect(studio.result.current.loading).toBe(true);
    await act(async () => finish(json({ styleId: null, style: null, referenceImage: 'hero.png' })));
    expect(studio.result.current.projectStyle?.referenceImage).toBe('hero.png');
    studio.rerender('other');
    expect(studio.result.current.styles).toEqual([pixelStyle]);
    expect(studio.result.current.projectStyle).toBeNull();
    await waitFor(() => expect(studio.result.current.loading).toBe(false));
  });

  it('lets an image preset skip the game reference for just one run', async () => {
    const fetchMock = mockStyleApi(null, 'look.png', true);
    renderRecipe();
    const toggle = await screen.findByRole('checkbox', { name: 'Use game style reference' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    const again = await screen.findByRole('button', { name: 'Generate again' });
    expect(toggle).toBeChecked();
    fireEvent.click(again);
    fireEvent.click(await screen.findByRole('button', { name: 'Use my own tool' }));
    const requests = () => fetchMock.mock.calls.filter(([url]) => url === '/api/generate/runs')
      .map(([, init]) => JSON.parse(String(init?.body)));
    await waitFor(() => expect(requests()).toHaveLength(2));
    expect(requests()[0]).toMatchObject({ projectId: 'game', recipeId: 'good', noReference: true });
    expect(requests()[1]).not.toHaveProperty('noReference');
  });

  it.each([false, true])('hides the reference toggle for advisory references or cutouts (cutout %s)', async cutout => {
    mockStyleApi(pixelStyle, 'look.png', cutout);
    const detail = imageRecipe();
    if (cutout) detail.manifest.pixo!.recipe!.models!.requires = ['remove-bg'];
    renderRecipe(detail);
    await screen.findByRole('button', { name: 'Style Project default · 16-bit pixel' });
    expect(screen.queryByRole('checkbox', { name: 'Use game style reference' })).not.toBeInTheDocument();
  });

  it('puts Project default first and sends an explicitly selected style with an image run', async () => {
    const fetchMock = mockStyleApi();
    const { onBrowseStyles } = renderRecipe();
    await openSection('Style');
    const style = await screen.findByRole('button', { name: '16-bit pixel' });
    const choices = screen.getByRole('group', { name: 'Style' });
    expect(within(choices).getAllByRole('button')[0]).toHaveTextContent('Project default');
    expect(within(choices).getByRole('button', { name: /Project default/ })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(style);
    expect(style).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Browse styles' }));
    expect(onBrowseStyles).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/generate/runs', expect.objectContaining({ method: 'POST' })));
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/api/generate/runs') && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ styleId: pixelStyle.id });
  });

  it('omits styleId when Project default is selected so the daemon resolves the current project style', async () => {
    const fetchMock = mockStyleApi(pixelStyle);
    renderRecipe();
    // Folded by default, and its summary already names what applies.
    expect(await screen.findByRole('button', { name: 'Style Project default · 16-bit pixel', expanded: false })).toBeInTheDocument();
    await openSection('Style');
    await screen.findByRole('button', { name: '16-bit pixel' });
    expect(screen.getByRole('button', { name: /^Project default/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/generate/runs', expect.objectContaining({ method: 'POST' })));
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/api/generate/runs') && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body))).not.toHaveProperty('styleId');
  });

  it('does not load or show art styles for code recipes', async () => {
    const fetchMock = mockStyleApi();
    renderRecipe(codeRecipe());
    await act(async () => {});
    expect(screen.queryByRole('group', { name: 'Style' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Browse styles' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends an explicit null style when No style overrides the project default', async () => {
    const fetchMock = mockStyleApi(pixelStyle);
    renderRecipe();
    await openSection('Style');
    const noStyle = await screen.findByRole('button', { name: 'No style' });
    await waitFor(() => expect(noStyle).toBeEnabled());
    fireEvent.click(noStyle);
    expect(noStyle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/generate/runs', expect.objectContaining({ method: 'POST' })));
    const request = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/api/generate/runs') && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body))).toHaveProperty('styleId', null);
  });

  it('localizes the picker and requests localized style data', async () => {
    const fetchMock = mockStyleApi();
    renderRecipe(imageRecipe(), 'zh-CN');
    await openSection('风格');
    await screen.findByRole('button', { name: '16-bit pixel' });
    const choices = screen.getByRole('group', { name: '风格' });
    expect(within(choices).getAllByRole('button')[0]).toHaveTextContent('项目默认');
    expect(screen.getByRole('button', { name: '浏览美术风格' })).toBeInTheDocument();
    const styleRequest = fetchMock.mock.calls.find(([url]) => String(url) === '/api/styles');
    expect(new Headers(styleRequest?.[1]?.headers).get('Accept-Language')).toBe('zh-CN');
  });

});
