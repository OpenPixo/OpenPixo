// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeRun, RecipeSummary } from '@openpixo/contracts';
import { I18nProvider } from '../../../src/i18n';
import { generatePresets } from '../../../src/components/generate/PresetCards';
import { resetStudioCacheForTests } from '../../../src/components/studio/studio-cache';
import { ToolGallery } from '../../../src/components/tools/ToolsPage';
import { ToolWorkspace } from '../../../src/components/tools/ToolWorkspace';
import { findTool, stepInputs, toolCopy, toolFileName, toolRuns, toolSlots, toolsInGroup } from '../../../src/components/tools/tools-catalog';
import { resetOpenPixoAccountStoreForTests } from '../../../src/hooks/useOpenPixoAccount';

const QUOTE_ID = '0b7c1f9e-6a3d-4a8e-9f1b-2c3d4e5f6a7b';

const walkSheet: RecipeSummary = { id: 'sprite-walk-sheet-8dir', title: '8-direction walk sheet', description: 'Step 1 of a walk animation', version: '0.2.0',
  surface: 'image', category: 'character', engines: ['any'], requires: ['t2i', 'i2i'],
  tool: { group: 'animation', title: '8-direction walk', title_i18n: { 'zh-CN': '8 方向行走' }, description: 'From one picture to a walk', steps: ['sprite-walk-8dir'] } };
const walk: RecipeSummary = { id: 'sprite-walk-8dir', title: '8-direction walk animation', description: 'Step 2', version: '0.3.0', surface: 'video',
  category: 'character', engines: ['any'], requires: ['i2v-loop'], acts: { on: ['image'], recipes: ['openpixo/sprite-walk-sheet-8dir'] } };
const trim: RecipeSummary = { id: 'act-trim', title: 'Trim', description: 'Cut empty edges', version: '0.1.1', surface: 'image', category: 'tool',
  engines: ['any'], requires: [], local: true, acts: { on: ['image'] }, tool: { group: 'picture', steps: [] } };
const iconSet: RecipeSummary = { id: 'item-icon-set', title: 'Item icon set', description: '', version: '0.1.0', surface: 'image', category: 'items', engines: ['any'], requires: ['t2i'] };

const sheetRecipe = { surface: 'image', category: 'character', engines: ['any'], prompt: 'p', models: { requires: ['t2i', 'i2i'] }, output: { dir: 'a', name: 'b' },
  generation: { count: { default: 2, max: 4 }, aspect: '16:9' }, oneOf: [['character', 'picture']], tool: walkSheet.tool,
  inputs: [{ name: 'character', label: 'Saved character', type: 'character-ref' }, { name: 'picture', label: 'Or a picture', type: 'image-ref' },
    { name: 'style', label: 'Art style', type: 'string' }] };
const walkRecipe = { surface: 'video', category: 'character', engines: ['any'], prompt: 'p', models: { requires: ['i2v-loop'] }, output: { dir: 'a', name: 'b' },
  acts: walk.acts, inputs: [{ name: 'source', type: 'image-ref', required: true }, { name: 'frames', label: 'Frames', type: 'select', options: ['21', '7'], default: '21' }] };

function sheetRun(overrides: Partial<RecipeRun> = {}): RecipeRun {
  return { id: 'run-sheet', projectId: null, recipeId: 'sprite-walk-sheet-8dir', recipeVersion: '0.2.0', surface: 'image', origin: 'user',
    inputs: { picture: 'references/abc.png' }, model: { provider: 'openpixo', id: 'openpixo-image-edit' }, status: 'ready',
    candidates: [{ id: 'c1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/data/recipe-runs/run-sheet/c1/primary.png', mime: 'image/png' }], checks: [] }],
    createdAt: 1_000, updatedAt: 1_000, ...overrides } as RecipeRun;
}

let api: { runs: RecipeRun[]; quoted: Array<Record<string, unknown>>; started: Array<Record<string, unknown>>; credits: number };
beforeEach(() => {
  resetStudioCacheForTests();
  api = { runs: [], quoted: [], started: [], credits: 12 };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    switch (url.pathname) {
      case '/api/openpixo/account': return Response.json({ availability: 'available', signedIn: true, user: { id: 'u1', email: 'dev@example.com', provider: 'email', displayName: 'Dev', avatarUrl: null } });
      case '/api/openpixo/credits': return Response.json({ available: 40, reserved: 0, subscription: null });
      case '/api/styles': return Response.json({ styles: [] });
      case '/api/recipes/sprite-walk-sheet-8dir': return Response.json({ ...walkSheet, manifest: { name: 'openpixo/sprite-walk-sheet-8dir', version: '0.2.0', pixo: { kind: 'recipe', recipe: sheetRecipe } } });
      case '/api/recipes/sprite-walk-8dir': return Response.json({ ...walk, manifest: { name: 'openpixo/sprite-walk-8dir', version: '0.3.0', pixo: { kind: 'recipe', recipe: walkRecipe } } });
      case '/api/generate/references': return Response.json({ ref: 'references/abc.png', mime: 'image/png', size: 4 });
      case '/api/generate/quote': api.quoted.push(body!);
        return Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'x' }, count: 1, credits: api.credits, available: 40,
          candidates: [{ credits: api.credits }], expiresAt: '2026-12-08T13:00:00.000Z', warnings: [] });
      case '/api/generate/runs':
        if (init?.method === 'POST') {
          api.started.push(body!);
          const run = sheetRun({ id: `run-${api.started.length}`, recipeId: String(body!.recipeId), status: 'generating', candidates: [], createdAt: 2_000 + api.started.length });
          api.runs = [run, ...api.runs];
          return Response.json(run, { status: 202 });
        }
        return Response.json({ runs: api.runs });
      default: return Response.json({}, { status: 404 });
    }
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetOpenPixoAccountStoreForTests(); });

describe('the Tools page catalogue', () => {
  it('finds each input a tool starts from', () => {
    expect(toolSlots(sheetRecipe as never)).toEqual({ picture: 'picture', character: 'character', name: null });
    expect(toolSlots({ inputs: [{ name: 'source', type: 'image-ref', required: true }, { name: 'name', type: 'string', required: true }] } as never))
      .toEqual({ picture: 'source', character: null, name: 'name' });
    expect(toolSlots({ inputs: [{ name: 'image', type: 'image-ref', required: true }] } as never).picture).toBe('image');
  });

  it('names files after the picture, and an uploaded picture by a short name', () => {
    expect(toolFileName('My Hero.PNG', 'x')).toBe('my_hero');
    expect(toolFileName(`references/${'ab'.repeat(32)}.png`, 'x')).toBe('picture_abababab');
    expect(toolFileName('勇者.png', 'walk')).toBe('walk');
  });

  it('shows a tool by its job, keeps its runs and its steps\' together, and carries step 1\'s words into a step', () => {
    expect(toolCopy(walkSheet, 'zh-CN').title).toBe('8 方向行走');
    expect(toolCopy(trim, 'en').title).toBe('Trim');
    expect(findTool([walkSheet, walk], 'openpixo/sprite-walk-sheet-8dir')).toBe(walkSheet);
    expect(findTool([walkSheet, walk], 'sprite-walk-8dir')).toBeNull();
    const runs = [sheetRun(), sheetRun({ id: 'run-walk', recipeId: 'openpixo/sprite-walk-8dir' }), sheetRun({ id: 'run-icons', recipeId: 'item-icon-set' })];
    expect(toolRuns(runs, walkSheet).map(run => run.id)).toEqual(['run-sheet', 'run-walk']);
    expect(stepInputs([{ name: 'source' }, { name: 'attack' }, { name: 'frames', default: '21' }] as never, sheetRun({ inputs: { attack: 'a slash' } })))
      .toEqual({ attack: 'a slash', frames: '21' });
  });

  it('orders a section by each tool\'s own order, unordered ones last in catalogue order', () => {
    const at = (id: string, order?: number) => ({ ...walkSheet, id, tool: { ...walkSheet.tool!, ...(order === undefined ? {} : { order }) } });
    expect(toolsInGroup([at('turnaround'), at('attack', 5), at('walk', 1), at('extra'), trim], 'animation').map(tool => tool.id))
      .toEqual(['walk', 'attack', 'turnaround', 'extra']);
  });

  it('keeps tools off 生成\'s presets', () => {
    expect(generatePresets([walkSheet, iconSet, trim], null).map(recipe => recipe.id)).toEqual(['item-icon-set']);
  });
});

describe('the Tools gallery', () => {
  it('shows each section with its tools as cards that open the tool', async () => {
    render(<I18nProvider initial="en"><ToolGallery recipes={[walkSheet, walk, trim, iconSet]} /></I18nProvider>);
    const animation = within(screen.getByRole('region', { name: 'Character animation' }));
    expect(animation.getByTestId('tools-card').dataset.recipeId).toBe('sprite-walk-sheet-8dir');
    expect(animation.getByText('8-direction walk')).toBeTruthy();
    const pictures = within(screen.getByRole('region', { name: 'Picture fixes' }));
    expect(pictures.getByText('Free')).toBeTruthy();
    expect(screen.queryByRole('region', { name: '3D' })).toBeNull();
    expect(screen.getAllByTestId('tools-card')).toHaveLength(2);
    fireEvent.click(animation.getByTestId('tools-card'));
    await waitFor(() => expect(window.location.pathname).toBe('/tools/sprite-walk-sheet-8dir'));
  });
});

describe('one tool', () => {
  function show() {
    render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId={null} files={[]} games={[{ id: 'p1', name: 'Game' }]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
  }
  const step = (n: number) => within(screen.getAllByTestId('tools-step').find(entry => entry.dataset.step === String(n))!);

  it('starts from an uploaded picture, and spends only after the price is confirmed', async () => {
    show();
    const first = step(1);
    await waitFor(() => expect(screen.getByRole('heading', { name: '8-direction walk' })).toBeTruthy());
    expect((first.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(true);
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'Knight.png', { type: 'image/png' });
    await act(async () => { fireEvent.change(screen.getByTestId('generate-upload-input'), { target: { files: [file] } }); });
    await waitFor(() => expect((first.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    expect(api.quoted).toEqual([expect.objectContaining({ recipeId: 'sprite-walk-sheet-8dir', projectId: null, inputs: { picture: 'references/abc.png' }, count: 2 })]);
    expect(api.started).toEqual([]);
    const confirm = await first.findByTestId('tools-confirm');
    expect(confirm.textContent).toBe('Confirm · 12 credits');
    await act(async () => { fireEvent.click(confirm); });
    expect(api.started).toEqual([expect.objectContaining({ recipeId: 'sprite-walk-sheet-8dir', quoteId: QUOTE_ID, inputs: { picture: 'references/abc.png' } })]);
  });

  it('runs step 2 on the picked result of step 1, priced on its own', async () => {
    api.runs = [sheetRun()];
    show();
    const second = step(2);
    expect(second.getByText('Finish step 1 and pick one of its results first.')).toBeTruthy();
    expect((second.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByTestId('tools-result'));
    await waitFor(() => expect((step(2).getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    expect(step(2).getByText(/Check the picture from step 1/)).toBeTruthy();
    await act(async () => { fireEvent.click(step(2).getByTestId('tools-run')); });
    expect(api.quoted).toEqual([{ recipeId: 'sprite-walk-8dir', projectId: null, inputs: { frames: '21' }, sourceCandidate: { runId: 'run-sheet', candidateId: 'c1' } }]);
    await act(async () => { fireEvent.click(await step(2).findByTestId('tools-confirm')); });
    expect(api.started).toEqual([expect.objectContaining({ recipeId: 'sprite-walk-8dir', quoteId: QUOTE_ID, sourceCandidate: { runId: 'run-sheet', candidateId: 'c1' } })]);
  });
});
