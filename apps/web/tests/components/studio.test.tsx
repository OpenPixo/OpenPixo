// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PluginManifestSchema, type RecipeDetail, type RecipeRun } from '@openpixo/contracts';
import { CandidateGrid } from '../../src/components/studio/CandidateGrid';
import { RecipeRunner } from '../../src/components/studio/RecipeRunner';
import { CharacterEditor } from '../../src/components/studio/CharacterEditor';
import { resetStudioCacheForTests } from '../../src/components/studio/studio-cache';
import { I18nProvider } from '../../src/i18n';

const reason = 'No configured image model supports i2i.';
function detail(id: string, title: string): RecipeDetail {
  return { id, title, description: 'A game asset recipe', version: '1.0.0', surface: 'image', category: 'character', engines: ['any'], requires: ['i2i'],
    manifest: PluginManifestSchema.parse({ specVersion: '1.0.0', name: `test/${id}`, title, version: '1.0.0', pixo: {
      kind: 'recipe', recipe: { surface: 'image', category: 'character', engines: ['any'],
        inputs: [{ name: 'prompt', label: 'Prompt', type: 'string', required: true },
          { name: 'reference', label: 'Reference', type: 'image-ref' },
          { name: 'character', label: 'Character', type: 'character-ref' },
          { name: 'aspect', label: 'Aspect', type: 'aspect', default: '1:1' },
          { name: 'variants', label: 'Variants', type: 'count', default: 2 }],
        prompt: '{{prompt}}', models: { requires: ['i2i'], recommended: ['image-model'] },
        generation: { count: { default: 2, max: 4 } }, output: { dir: 'art', name: 'fox' } },
    } }),
  };
}
const good = detail('good', 'Fox sprites');
const blocked = detail('blocked', 'Unavailable recipe');
const ready: RecipeRun = {
  id: 'run-1', projectId: 'game', recipeId: 'good', recipeVersion: '1.0.0', inputs: {}, model: { provider: 'test', id: 'image-model' },
  status: 'ready', createdAt: 1, updatedAt: 2, candidates: [
    { id: 'candidate-1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/staging/1.png', mime: 'image/png' }], checks: [{ check: 'has-alpha', ok: true }] },
    { id: 'candidate-2', index: 1, stagedFiles: [{ role: 'primary', ref: 'C:/staging/2.png', mime: 'image/png' }], checks: [{ check: 'has-alpha', ok: false, detail: 'Opaque background' }] },
  ],
};
const characters = [{ slug: 'fox', name: 'Fox', description: 'An orange fox', references: ['art/ref.png'], style: 'pixel', notes: '' }];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
beforeEach(resetStudioCacheForTests);
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Studio', () => {
  it('shows the affected icons without a row for each passing cell in the candidate preview', () => {
    const run: RecipeRun = { ...ready, recipeId: 'item-icon-set', candidates: [{ ...ready.candidates[0]!, checks: [
      { check: 'icon-cell', ok: true, item: 'coin', cell: 1 },
      { check: 'icon-cell', ok: false, item: 'key', cell: 2, issue: 'empty' },
      { check: 'icon-cell', ok: false, item: 'bell', cell: 3, issue: 'edge' },
    ] }] };
    render(<I18nProvider initial="zh-CN"><CandidateGrid run={run} pending={false} selected={[]}
      onAdopt={vi.fn()} onOpenFile={vi.fn()} onSelect={vi.fn()} /></I18nProvider>);
    expect(screen.getByText(/第 2 格（key）为空/)).toBeVisible();
    expect(screen.getByText(/第 3 格（bell）的图标贴近边缘/)).toBeVisible();
    expect(screen.queryByText(/icon-cell/)).toBeNull();
  });

  it('shows model rejection, submits inputs, polls, and adopts only selected candidates', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/generate/quote') return json({ paid: false, model: { provider: 'test', id: 'image-model' }, count: 3 });
      if (url === '/api/generate/runs') {
        const body = JSON.parse(String(init?.body));
        return body.recipeId === 'blocked' ? json({ error: { code: 'RECIPE_NO_MODEL', message: reason } }, 409)
          : json({ ...ready, status: 'queued', candidates: [] }, 202);
      }
      if (url === '/api/generate/runs/run-1') return json(ready);
      if (url === '/api/generate/runs/run-1/adopt') return json({ ...ready,
        candidates: ready.candidates.map(candidate => candidate.id === 'candidate-2' ? { ...candidate, adoptedPaths: ['art/fox-2.png'] } : candidate) });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    const refresh = vi.fn(async () => {});
    const openFile = vi.fn();
    const onUnavailable = vi.fn();
    const runner = (recipe: RecipeDetail, unavailable?: string) => (
      <I18nProvider initial="en">
        <RecipeRunner key={recipe.id} projectId="game" files={[]} detail={recipe} characters={characters}
          referencePaths={['art/ref.png']} onAdopted={refresh} onOpenFile={openFile} onOpenExtensions={vi.fn()}
          onUnavailable={onUnavailable} {...(unavailable ? { unavailable } : {})} />
      </I18nProvider>
    );
    const { rerender } = render(runner(blocked));
    fireEvent.change(await screen.findByLabelText(/Prompt/), { target: { value: 'fox' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await screen.findByRole('button', { name: 'Set up provider' });
    expect(screen.queryByText(reason)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Set up provider' })).toBeTruthy();
    rerender(runner(good));
    fireEvent.change(await screen.findByLabelText(/Prompt/), { target: { value: 'A walking fox' } });
    fireEvent.change(screen.getByLabelText('Character'), { target: { value: 'fox' } });
    fireEvent.change(screen.getByLabelText('Variants'), { target: { value: '3' } });
    expect(screen.getByLabelText<HTMLSelectElement>('Reference').value).toBe('art/ref.png');
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await screen.findByText(/has-alpha: Failed/);
    expect(fetchMock).toHaveBeenCalledWith('/api/generate/runs', expect.objectContaining({ method: 'POST', body: JSON.stringify({
      recipeId: 'good', inputs: { aspect: '1:1', variants: 3, reference: 'art/ref.png', prompt: 'A walking fox', character: 'fox' }, projectId: 'game',
    }) }));
    expect(fetchMock).toHaveBeenCalledWith('/api/generate/runs/run-1', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge Candidate 2' }));
    expect(screen.getByRole('dialog', { name: 'Candidate 2' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Candidate 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Adopt selected' }));
    await screen.findByRole('button', { name: 'art/fox-2.png' });
    expect(fetchMock).toHaveBeenCalledWith('/api/generate/runs/run-1/adopt', expect.objectContaining({ method: 'POST', body: '{"projectId":"game","candidateIds":["candidate-2"]}' }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'art/fox-2.png' }));
    expect(openFile).toHaveBeenCalledWith('art/fox-2.png');
    expect(screen.getByRole('button', { name: 'Generate again' })).toBeTruthy();
  });

  it('shows missing skills from a code recipe 409 with a route to project extensions', async () => {
    const code: RecipeDetail = { ...good, id: 'code', title: 'Save system', surface: 'code', category: 'feature', requires: [],
      manifest: PluginManifestSchema.parse({ specVersion: '1.0.0', name: 'test/code', version: '1.0.0',
        pixo: { kind: 'recipe', recipe: { surface: 'code', category: 'feature', inputs: [] }, useCase: { query: 'Add saves' } } }) };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/api/generate/runs')) return json({ status: 'missing-skills', query: 'Add saves', missingSkills: ['godot-gdscript'] }, 409);
      throw new Error(url);
    }));
    const extensions = vi.fn();
    render(<I18nProvider initial="en"><RecipeRunner projectId="game" files={[]} detail={code}
      characters={[]} referencePaths={[]} onUnavailable={vi.fn()} onAdopted={vi.fn()}
      onOpenFile={vi.fn()} onOpenExtensions={extensions} /></I18nProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Generate' }));
    await screen.findByText('godot-gdscript');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Manage extensions' }));
    expect(extensions).toHaveBeenCalledOnce();
  });

  it('creates and edits a character without sending its slug in the update body', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(characters[0], 201);
      if (init?.method === 'PUT') return json({ ...characters[0], style: 'ink' });
      throw new Error(url);
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSaved = vi.fn();
    const { unmount } = render(<I18nProvider initial="en"><CharacterEditor projectId="game"
      onSaved={onSaved} onClose={vi.fn()} /></I18nProvider>);
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Slug'), { target: { value: 'fox' } });
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Fox' } });
    fireEvent.change(dialog.getByLabelText('Description'), { target: { value: 'An orange fox' } });
    fireEvent.change(dialog.getByLabelText(/Reference image paths/), { target: { value: 'art/ref.png' } });
    fireEvent.change(dialog.getByLabelText('Style'), { target: { value: 'pixel' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(characters[0]));
    unmount();
    render(<I18nProvider initial="en"><CharacterEditor projectId="game" card={characters[0]!}
      onSaved={onSaved} onClose={vi.fn()} /></I18nProvider>);
    const edit = within(screen.getByRole('dialog'));
    expect(edit.getByLabelText<HTMLInputElement>('Slug').disabled).toBe(true);
    fireEvent.change(edit.getByLabelText('Style'), { target: { value: 'ink' } });
    fireEvent.click(edit.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ...characters[0], style: 'ink' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/projects/game/characters', expect.objectContaining({ method: 'POST', body: JSON.stringify(characters[0]) }));
    const { slug: _slug, ...update } = { ...characters[0], style: 'ink' };
    expect(fetchMock).toHaveBeenCalledWith('/api/projects/game/characters/fox', expect.objectContaining({ method: 'PUT', body: JSON.stringify(update) }));
  });
});
