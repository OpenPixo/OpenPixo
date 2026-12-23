// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeRun, RecipeSummary } from '@openpixo/contracts';
import { I18nProvider } from '../../../src/i18n';
import { generatePresets } from '../../../src/components/generate/PresetCards';
import { resetStudioCacheForTests } from '../../../src/components/studio/studio-cache';
import { ToolGallery, ToolsPage } from '../../../src/components/tools/ToolsPage';
import { ToolWorkspace } from '../../../src/components/tools/ToolWorkspace';
import { findTool, stepInputs, toolCopy, toolFileName, toolRuns, toolSlots, toolsInGroup } from '../../../src/components/tools/tools-catalog';
import { resetOpenPixoAccountStoreForTests } from '../../../src/hooks/useOpenPixoAccount';
import { forgetPaidRequestsForTests } from '../../../src/hooks/usePaidRequest';
import { handedPicture, handOffPicture, resetHandedPictureForTests } from '../../../src/components/tools/picture-handoff';
import { refreshMotionStatus } from '../../../src/providers/motion';
import { MotionPage } from '../../../src/components/motion/MotionPage';

const QUOTE_ID = '0b7c1f9e-6a3d-4a8e-9f1b-2c3d4e5f6a7b';

const walkSheet: RecipeSummary = { id: 'sprite-walk-sheet-8dir', title: '8-direction walk sheet', description: 'Step 1 of a walk animation', version: '0.2.0',
  surface: 'image', category: 'character', engines: ['any'], requires: ['t2i', 'i2i'],
  tool: { group: 'animation', title: '8-direction walk', title_i18n: { 'zh-CN': '8 方向行走' }, description: 'From one picture to a walk', steps: ['sprite-walk-8dir'] } };
const walk: RecipeSummary = { id: 'sprite-walk-8dir', title: '8-direction walk animation', description: 'Step 2', version: '0.3.0', surface: 'video',
  category: 'character', engines: ['any'], requires: ['i2v-loop'], acts: { on: ['image'], recipes: ['openpixo/sprite-walk-sheet-8dir'] } };
const trim: RecipeSummary = { id: 'act-trim', title: 'Trim', description: 'Cut empty edges', version: '0.1.1', surface: 'image', category: 'tool',
  engines: ['any'], requires: [], local: true, acts: { on: ['image'] }, tool: { group: 'picture', steps: [] } };
const modelFromImage: RecipeSummary = { id: 'model-from-image', title: '3D model from image', description: 'One picture to a model', version: '0.1.1', surface: 'model3d',
  category: '3d', engines: ['any'], requires: ['image-to-3d'], tool: { group: '3d', steps: [] } };
const iconSet: RecipeSummary = { id: 'item-icon-set', title: 'Item icon set', description: '', version: '0.1.0', surface: 'image', category: 'items', engines: ['any'], requires: ['t2i'] };

const sheetRecipe = { surface: 'image', category: 'character', engines: ['any'], prompt: 'p', models: { requires: ['t2i', 'i2i'] }, output: { dir: 'a', name: 'b' },
  generation: { count: { default: 2, max: 4 }, aspect: '16:9' }, oneOf: [['character', 'picture']], tool: walkSheet.tool,
  inputs: [{ name: 'character', label: 'Saved character', type: 'character-ref' }, { name: 'picture', label: 'Or a picture', type: 'image-ref' },
    { name: 'style', label: 'Art style', type: 'string' }] };
const modelRecipe = { surface: 'model3d', category: '3d', engines: ['any'], prompt: 'p', models: { requires: ['image-to-3d'] }, output: { dir: 'a', name: 'b' },
  generation: { count: { default: 1, max: 2 } }, tool: modelFromImage.tool,
  inputs: [{ name: 'image', label: 'Reference image', type: 'image-ref', required: true }, { name: 'name', label: 'File name', type: 'string', required: true }] };
const walkRecipe = { surface: 'video', category: 'character', engines: ['any'], prompt: 'p', models: { requires: ['i2v-loop'] }, output: { dir: 'a', name: 'b' },
  acts: walk.acts, inputs: [{ name: 'source', type: 'image-ref', required: true }, { name: 'frames', label: 'Frames', type: 'select', options: ['21', '7'], default: '21' }] };

function sheetRun(overrides: Partial<RecipeRun> = {}): RecipeRun {
  return { id: 'run-sheet', projectId: null, recipeId: 'sprite-walk-sheet-8dir', recipeVersion: '0.2.0', surface: 'image', origin: 'user',
    inputs: { picture: 'references/abc.png' }, model: { provider: 'openpixo', id: 'openpixo-image-edit' }, status: 'ready',
    candidates: [{ id: 'c1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/data/recipe-runs/run-sheet/c1/primary.png', mime: 'image/png' }], checks: [] }],
    createdAt: 1_000, updatedAt: 1_000, ...overrides } as RecipeRun;
}

let api: { runs: RecipeRun[]; quoted: Array<Record<string, unknown>>; started: Array<Record<string, unknown>>; credits: number;
  /** The ids of the next prices, in order; then `QUOTE_ID`. */
  quoteIds: string[];
  /** How the next starts fail, in order: `lost` reaches the daemon but its answer never arrives, `forgot` is a price the daemon no longer knows. */
  startFails: Array<'lost' | 'forgot'>;
  /** While set, a quote answers only once it settles: a slow price. */
  quoteGate?: Promise<void>;
  /** While set, reading the recipe list fails. */
  recipesDown?: boolean;
  recipes?: RecipeSummary[];
  /** The refs the next uploads are stored under, in order; then `references/abc.png`. */
  uploads: string[];
  /** While set, uploading a picture with no game fails the way an over-size picture does. */
  referenceFails?: boolean;
  /** 动态角色's service, when this build has it. */
  motion?: unknown;
  motionCharacters?: unknown[] };
beforeEach(() => {
  resetStudioCacheForTests();
  api = { runs: [], quoted: [], started: [], credits: 12, uploads: [], quoteIds: [], startFails: [] };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    switch (url.pathname) {
      case '/api/openpixo/account': return Response.json({ availability: 'available', signedIn: true, user: { id: 'u1', email: 'dev@example.com', provider: 'email', displayName: 'Dev', avatarUrl: null } });
      case '/api/openpixo/credits': return Response.json({ available: 40, reserved: 0, subscription: null });
      case '/api/styles': return Response.json({ styles: [] });
      case '/api/projects/gallery-game/files': return Response.json({ files: [] });
      case '/api/projects/styled/art-style': return Response.json({ styleId: null, style: null, referenceImage: 'guide.png', autoReference: true });
      case '/api/recipes/sprite-walk-sheet-8dir': return Response.json({ ...walkSheet, manifest: { name: 'openpixo/sprite-walk-sheet-8dir', version: '0.2.0', pixo: { kind: 'recipe', recipe: sheetRecipe } } });
      case '/api/recipes/sprite-walk-8dir': return Response.json({ ...walk, manifest: { name: 'openpixo/sprite-walk-8dir', version: '0.3.0', pixo: { kind: 'recipe', recipe: walkRecipe } } });
      case '/api/generate/references': if (api.referenceFails) return Response.json({ error: { code: 'RECIPE_INVALID', message: 'A reference picture can be at most 16 MB.' } }, { status: 400 });
        return Response.json({ ref: api.uploads.shift() ?? 'references/abc.png', mime: 'image/png', size: 4 });
      case '/api/motion/service': return api.motion ? Response.json(api.motion) : Response.json({}, { status: 404 });
      case '/api/motion/characters': return Response.json({ characters: api.motionCharacters ?? [], suggestions: [] });
      case '/api/recipes': return api.recipesDown ? Response.json({ error: { code: 'DOWN', message: 'down' } }, { status: 503 }) : Response.json(api.recipes ?? []);
      case '/api/recipes/model-from-image': return Response.json({ ...modelFromImage, manifest: { name: 'openpixo/model-from-image', version: '0.1.1', pixo: { kind: 'recipe', recipe: modelRecipe } } });
      case '/api/generate/quote': api.quoted.push(body!);
        if (api.quoteGate) await api.quoteGate;
        return Response.json({ ...(body?.projectId === 'styled' && !body.noReference ? { styleReference: 'guide.png' } : {}),
          paid: true, quoteId: api.quoteIds.shift() ?? QUOTE_ID, model: { provider: 'openpixo', id: 'x' }, count: 1, credits: api.credits, available: 40,
          candidates: [{ credits: api.credits }], expiresAt: '2999-12-08T13:00:00.000Z', warnings: [] });
      case '/api/generate/runs':
        if (init?.method === 'POST') {
          api.started.push(body!);
          const fails = api.startFails.shift();
          if (fails === 'lost') throw new TypeError('Failed to fetch');
          if (fails === 'forgot') return Response.json({ error: { code: 'RECIPE_QUOTE_UNKNOWN', message: 'This price has expired or was never given.' } }, { status: 409 });
          const run = sheetRun({ id: `run-${api.started.length}`, recipeId: String(body!.recipeId), status: 'generating', candidates: [], createdAt: 2_000 + api.started.length });
          api.runs = [run, ...api.runs];
          return Response.json(run, { status: 202 });
        }
        return Response.json({ runs: api.runs });
      default: return Response.json({}, { status: 404 });
    }
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetOpenPixoAccountStoreForTests(); resetHandedPictureForTests(); forgetPaidRequestsForTests(); });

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
    // pictures named in Chinese keep apart, by a short stable hash of the name
    const hero = toolFileName('勇者.png', 'walk'), mage = toolFileName('法师.png', 'walk');
    expect(hero).toMatch(/^walk_[a-f0-9]{8}$/u);
    expect(hero).not.toBe(mage);
    expect(toolFileName('uploads/勇者.png', 'walk')).toBe(hero);
    expect(toolFileName('勇者2.png', 'walk')).toMatch(/^2_[a-f0-9]{8}$/u);
    expect(toolFileName('勇者2.png', 'walk')).not.toBe(toolFileName('法师2.png', 'walk'));
    expect(toolFileName('Héros.png', 'x')).toBe('heros');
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

  it('shows one kind of tool at a time from its tab, and 3D among the big tools', () => {
    render(<I18nProvider initial="en"><ToolGallery recipes={[walkSheet, walk, trim, modelFromImage]} /></I18nProvider>);
    const featured = within(screen.getByRole('region', { name: '3D' }));
    expect(featured.getByTestId('tools-card').dataset.recipeId).toBe('model-from-image');
    expect(screen.getAllByTestId('tools-tab').map(tab => tab.dataset.tab)).toEqual(['all', 'featured', 'animation', 'picture']);
    fireEvent.click(screen.getAllByTestId('tools-tab').find(tab => tab.dataset.tab === 'picture')!);
    expect(screen.queryByRole('region', { name: 'Character animation' })).toBeNull();
    expect(screen.queryByRole('region', { name: '3D' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Picture fixes' })).toBeTruthy();
    expect(screen.getAllByTestId('tools-card').map(card => card.dataset.recipeId)).toEqual(['act-trim']);
  });

  it('stands a sprite tool for one cut-out frame of its own example', () => {
    render(<I18nProvider initial="en"><ToolGallery recipes={[walkSheet, walk]} /></I18nProvider>);
    const art = screen.getByTestId('tools-card').querySelector('img');
    expect(art?.getAttribute('src')).toBe('/tools-art/poster-sprite-walk-sheet-8dir.webp');
  });
});

describe('starting from a picture on the gallery', () => {
  const knight = () => new File([new Uint8Array([1, 2, 3, 4])], 'Knight.png', { type: 'image/png' });

  it('asks what the picture should become, and hands it to the tool picked', async () => {
    render(<I18nProvider initial="en"><ToolGallery recipes={[walkSheet, walk, trim]} /></I18nProvider>);
    const file = knight();
    fireEvent.change(screen.getByTestId('tools-hero-input'), { target: { files: [file] } });
    const choices = within(screen.getByTestId('tools-hero-chooser')).getAllByTestId('tools-hero-choice');
    expect(choices.map(choice => choice.dataset.to)).toEqual(['sprite-walk-sheet-8dir', 'act-trim']);
    fireEvent.click(choices[1]!);
    await waitFor(() => expect(window.location.pathname).toBe('/tools/act-trim'));
    expect(handedPicture('act-trim')).toBe(file);
    expect(handedPicture('sprite-walk-sheet-8dir')).toBeNull();
  });

  it('turns away a file that is not a picture', () => {
    render(<I18nProvider initial="en"><ToolGallery recipes={[walkSheet, walk, trim]} /></I18nProvider>);
    fireEvent.change(screen.getByTestId('tools-hero-input'), { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
    expect(screen.getByRole('alert').textContent).toContain('choose a PNG, JPG or WebP');
    expect(screen.queryByTestId('tools-hero-chooser')).toBeNull();
  });

  it('leads a tool\'s page with its finished result, not the sheet on the way there', () => {
    const withExample = { ...walkSheet, examples: [{ title: 'Adventurer', prompt: '', before: 'examples/a-before.webp', after: 'examples/a-after.webp', cover: 'examples/a-cover.webp' }] };
    render(<I18nProvider initial="en"><ToolWorkspace tool={withExample} recipes={[withExample, walk]} projectId={null} files={[]} games={[]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    expect(screen.getByTestId('tools-example-picture').getAttribute('src')).toBe('/api/recipes/sprite-walk-sheet-8dir/examples/0/cover');
  });

  it('the tool opens with that picture uploaded, ready to price', async () => {
    handOffPicture(knight(), 'sprite-walk-sheet-8dir');
    render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId={null} files={[]} games={[]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    const first = within(screen.getAllByTestId('tools-step').find(entry => entry.dataset.step === '1')!);
    await waitFor(() => expect((first.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    expect(api.quoted).toEqual([expect.objectContaining({ recipeId: 'sprite-walk-sheet-8dir', inputs: { picture: 'references/abc.png' } })]);
    expect(handedPicture('sprite-walk-sheet-8dir')).toBeNull();
  });

  it('says so when the dropped picture could not be uploaded, instead of opening empty', async () => {
    api.referenceFails = true;
    handOffPicture(knight(), 'sprite-walk-sheet-8dir');
    render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId={null} files={[]} games={[]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    expect((await screen.findByTestId('tools-handed-problem')).textContent).toContain('The picture you dropped could not be added');
    expect(screen.queryByTestId('tools-picture-preview')).toBeNull();
  });

  it('says so when the dropped picture could not be added to the game', async () => {
    handOffPicture(knight(), 'sprite-walk-sheet-8dir');
    // The game's file upload answers 404 in this harness, so nothing is written.
    render(<I18nProvider initial="zh-CN"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId="p1" files={[]} games={[{ id: 'p1', name: 'Game' }]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    expect((await screen.findByTestId('tools-handed-problem')).textContent).toContain('拖进来的图片没能加进来');
  });
});

describe('picture previews on a tool\'s page', () => {
  let made: string[];
  let revoked: string[];
  beforeEach(() => {
    made = []; revoked = [];
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: () => { const url = `blob:preview-${made.length + 1}`; made.push(url); return url; },
      revokeObjectURL: (url: string) => { revoked.push(url); },
    }));
  });
  const upload = (name: string) => act(async () => {
    fireEvent.change(screen.getByTestId('generate-upload-input'), { target: { files: [new File([new Uint8Array([1, 2, 3, 4])], name, { type: 'image/png' })] } });
  });

  it('lets go of a replaced preview at once and of the last one when the page closes, even in strict mode', async () => {
    api.uploads = ['references/a.png', 'references/b.png'];
    const { unmount } = render(<StrictMode><I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId={null} files={[]} games={[]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider></StrictMode>);
    await upload('A.png');
    await waitFor(() => expect(screen.getByTestId('tools-picture-preview').getAttribute('src')).toBe('blob:preview-1'));
    // Strict mode's extra unmount and mount let go of nothing that is still shown.
    await act(async () => { await Promise.resolve(); });
    expect(revoked).toEqual([]);
    await upload('B.png');
    await waitFor(() => expect(screen.getByTestId('tools-picture-preview').getAttribute('src')).toBe('blob:preview-2'));
    expect(revoked).toEqual(['blob:preview-1']);
    unmount();
    await act(async () => { await Promise.resolve(); });
    expect(revoked).toEqual(['blob:preview-1', 'blob:preview-2']);
  });

  it('lets go of the preview of a picture dropped on the gallery when the page closes', async () => {
    handOffPicture(new File([new Uint8Array([1, 2, 3, 4])], 'Knight.png', { type: 'image/png' }), 'sprite-walk-sheet-8dir');
    const { unmount } = render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId={null} files={[]} games={[]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(screen.getByTestId('tools-picture-preview').getAttribute('src')).toBe('blob:preview-1'));
    unmount();
    await act(async () => { await Promise.resolve(); });
    expect(revoked).toEqual(['blob:preview-1']);
  });
});

describe('动态角色 on the Tools page', () => {
  const service = { paused: false, priceVersion: 4, price: 250, fullPrice: 320, livingCgPrice: 90, livingCgRemoveUiPrice: 15, outfitPrice: 30, portraitPrice: 4,
    portraitPicturePrice: 7, portraitsPerDay: 5, portraitsLeft: 5 };
  it("offers its two ways in with their prices, and the user's latest characters", async () => {
    api.motion = { available: true, signedIn: true, service };
    api.motionCharacters = [{ id: '22222222-2222-4333-8444-555555555555', name: 'Fox Knight', mode: 'bust', state: 'ready', portraitId: null,
      file: { bytes: 12_100_000, sha256: 'a'.repeat(64) }, job: null, createdAt: '2026-11-28T00:00:00.000Z', updatedAt: '2026-11-28T00:00:00.000Z' }];
    await refreshMotionStatus();
    render(<I18nProvider initial="en"><ToolGallery recipes={[walkSheet, walk, trim]} /></I18nProvider>);
    const motion = within(await screen.findByRole('region', { name: 'Moving character' }));
    expect(motion.getByTestId('tools-motion-standing').textContent).toContain('Portrait from 4 · Bust 250 / Full 320 cr');
    expect(motion.getByTestId('tools-motion-cg').textContent).toContain('90 credits');
    expect((await motion.findByTestId('tools-motion-work')).textContent).toContain('Fox Knight');
    fireEvent.click(motion.getByTestId('tools-motion-cg'));
    expect(window.location.pathname).toBe('/motion/new-cg');
    fireEvent.click(motion.getByTestId('tools-motion-all'));
    expect(window.location.pathname).toBe('/motion');
    cleanup();
    api.motionCharacters = [];
    render(<I18nProvider initial="en"><MotionPage characterId={undefined} games={[]} onOpenAccount={vi.fn()} onOpenProject={vi.fn()} /></I18nProvider>);
    expect(screen.getByTestId('motion-card').textContent).toContain('Fox Knight');
    await waitFor(() => expect(screen.queryByTestId('motion-card')).toBeNull());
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
    expect(first.getByText(/This version has not been verified end to end/)).toBeTruthy();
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

/** The button a step shows now: its price to confirm, or the one that asks for a price. */
const stepButton = (scope: ReturnType<typeof within>) => (scope.queryByTestId('tools-confirm') ?? scope.getByTestId('tools-run')) as HTMLButtonElement;

describe('a price buys only what it was shown for', () => {
  function show(tool: RecipeSummary = walkSheet) {
    render(<I18nProvider initial="en"><ToolWorkspace tool={tool} recipes={[walkSheet, walk, modelFromImage]} projectId={null} files={[]} games={[{ id: 'p1', name: 'Game' }]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
  }
  const step = (n: number) => within(screen.getAllByTestId('tools-step').find(entry => entry.dataset.step === String(n))!);
  const twoSheets = () => sheetRun({ candidates: [
    { id: 'c1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/data/recipe-runs/run-sheet/c1/primary.png', mime: 'image/png' }], checks: [] },
    { id: 'c2', index: 1, stagedFiles: [{ role: 'primary', ref: 'C:/data/recipe-runs/run-sheet/c2/primary.png', mime: 'image/png' }], checks: [] },
  ] });

  it('asks for a new price when another result of step 1 is picked after step 2 was priced', async () => {
    api.runs = [twoSheets()];
    show();
    fireEvent.click(await screen.findByTestId('tools-result'));
    await waitFor(() => expect((step(2).getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(step(2).getByTestId('tools-run')); });
    await step(2).findByTestId('tools-confirm');
    expect(api.quoted.at(-1)).toMatchObject({ sourceCandidate: { runId: 'run-sheet', candidateId: 'c1' } });

    // The user picks the second sheet, then presses the step-2 button again.
    expect(step(2).getByTestId('tools-step-source').textContent).toBe('Uses result 1 of step 1.');
    fireEvent.click(screen.getAllByTestId('tools-sibling')[1]!);
    expect(step(2).getByTestId('tools-step-source').textContent).toBe('Uses result 2 of step 1.');
    expect(step(2).queryByTestId('tools-confirm')).toBeNull();
    await act(async () => { fireEvent.click(stepButton(step(2))); });
    expect(api.started).toEqual([]);
    expect(api.quoted.at(-1)).toMatchObject({ sourceCandidate: { runId: 'run-sheet', candidateId: 'c2' } });
    await act(async () => { fireEvent.click(await step(2).findByTestId('tools-confirm')); });
    expect(api.started).toEqual([expect.objectContaining({ recipeId: 'sprite-walk-8dir', quoteId: QUOTE_ID, sourceCandidate: { runId: 'run-sheet', candidateId: 'c2' } })]);
  });

  it('asks for a new price when another picture is uploaded after step 1 was priced', async () => {
    api.uploads = ['references/sprite-a.png', 'references/sprite-b.png'];
    show();
    const first = step(1);
    await waitFor(() => expect(screen.getByRole('heading', { name: '8-direction walk' })).toBeTruthy());
    const upload = (name: string) => act(async () => {
      fireEvent.change(screen.getByTestId('generate-upload-input'), { target: { files: [new File([new Uint8Array([1, 2, 3, 4])], name, { type: 'image/png' })] } });
    });
    await upload('Sprite A.png');
    await waitFor(() => expect((first.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    await first.findByTestId('tools-confirm');
    expect(api.quoted.at(-1)).toMatchObject({ inputs: { picture: 'references/sprite-a.png' } });

    // The user swaps in sprite B, then presses where Confirm was.
    await upload('Sprite B.png');
    await waitFor(() => expect(first.queryByTestId('tools-confirm')).toBeNull());
    await act(async () => { fireEvent.click(stepButton(first)); });
    expect(api.started).toEqual([]);
    expect(api.quoted.at(-1)).toMatchObject({ inputs: { picture: 'references/sprite-b.png' } });
    await act(async () => { fireEvent.click(await first.findByTestId('tools-confirm')); });
    expect(api.started).toEqual([expect.objectContaining({ quoteId: QUOTE_ID, inputs: { picture: 'references/sprite-b.png' } })]);
  });

  it('can skip the game style once for a walk sheet without replacing the character picture', async () => {
    render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId="styled"
      files={[{ name: 'hero.png' }] as never} games={[{ id: 'styled', name: 'Game' }]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    const first = step(1);
    const toggle = await screen.findByRole('checkbox', { name: 'Use game style reference' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.change(await screen.findByTestId('tools-game-picture'), { target: { value: 'hero.png' } });
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    await first.findByTestId('tools-confirm');
    expect(api.quoted[0]).not.toHaveProperty('noReference');
    expect(first.getByText(/guide\.png/)).toBeTruthy();
    fireEvent.click(toggle);
    expect(first.queryByTestId('tools-confirm')).toBeNull();
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    expect(api.quoted.at(-1)).toMatchObject({ noReference: true, inputs: { picture: 'hero.png' } });
    await act(async () => { fireEvent.click(await first.findByTestId('tools-confirm')); });
    expect(api.started).toMatchObject([{ quoteId: QUOTE_ID, noReference: true, inputs: { picture: 'hero.png' } }]);
    await waitFor(() => expect(toggle.checked).toBe(true));
  });

  it('asks for a new price when another game picture is selected after step 1 was priced', async () => {
    render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId="p1"
      files={[{ name: 'sprites/a.png' }, { name: 'sprites/b.png' }] as never} games={[{ id: 'p1', name: 'Game' }]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    const first = step(1);
    const picker = await screen.findByTestId('tools-game-picture');
    fireEvent.change(picker, { target: { value: 'sprites/a.png' } });
    await waitFor(() => expect((first.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    await first.findByTestId('tools-confirm');
    expect(api.quoted.at(-1)).toMatchObject({ inputs: { picture: 'sprites/a.png' } });

    fireEvent.change(picker, { target: { value: 'sprites/b.png' } });
    expect(first.queryByTestId('tools-confirm')).toBeNull();
    await act(async () => { fireEvent.click(stepButton(first)); });
    expect(api.started).toEqual([]);
    expect(api.quoted.at(-1)).toMatchObject({ inputs: { picture: 'sprites/b.png' } });
    await act(async () => { fireEvent.click(await first.findByTestId('tools-confirm')); });
    expect(api.started).toEqual([expect.objectContaining({ quoteId: QUOTE_ID, inputs: { picture: 'sprites/b.png' } })]);
  });

  it('asks for a new price when a step-2 setting changes after it was priced', async () => {
    api.runs = [sheetRun()];
    show();
    fireEvent.click(await screen.findByTestId('tools-result'));
    await waitFor(() => expect((step(2).getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    await act(async () => { fireEvent.click(step(2).getByTestId('tools-run')); });
    await step(2).findByTestId('tools-confirm');

    fireEvent.change(step(2).getByRole('combobox'), { target: { value: '7' } });
    expect(step(2).queryByTestId('tools-confirm')).toBeNull();
    await act(async () => { fireEvent.click(stepButton(step(2))); });
    expect(api.started).toEqual([]);
    expect(api.quoted.at(-1)).toMatchObject({ inputs: { frames: '7' } });
  });

  it('drops a price that arrives after step 1 was changed', async () => {
    show();
    const first = step(1);
    await waitFor(() => expect(screen.getByRole('heading', { name: '8-direction walk' })).toBeTruthy());
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'Knight.png', { type: 'image/png' });
    await act(async () => { fireEvent.change(screen.getByTestId('generate-upload-input'), { target: { files: [file] } }); });
    await waitFor(() => expect((first.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));

    let answer!: () => void;
    api.quoteGate = new Promise(resolve => { answer = resolve; });
    await act(async () => { fireEvent.click(first.getByTestId('tools-run')); });
    expect(api.quoted).toEqual([expect.objectContaining({ count: 2 })]);
    // While that price is on its way, the user asks for three results.
    fireEvent.change(first.getByTestId('tools-count'), { target: { value: '3' } });
    api.quoteGate = undefined;
    await act(async () => { answer(); await new Promise(resolve => setTimeout(resolve, 0)); });

    expect(first.queryByTestId('tools-confirm')).toBeNull();
    await act(async () => { fireEvent.click(stepButton(first)); });
    expect(api.started).toEqual([]);
    expect(api.quoted.at(-1)).toMatchObject({ count: 3 });
    await act(async () => { fireEvent.click(await first.findByTestId('tools-confirm')); });
    expect(api.started).toEqual([expect.objectContaining({ count: 3, quoteId: QUOTE_ID })]);
  });
});

describe('a paid step whose answer is lost', () => {
  const AGAIN = /you will not be charged twice/;
  function show() {
    return render(<I18nProvider initial="en"><ToolWorkspace tool={walkSheet} recipes={[walkSheet, walk]} projectId={null} files={[]} games={[]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
  }
  const step = (n: number) => within(screen.getAllByTestId('tools-step').find(entry => entry.dataset.step === String(n))!);
  const pressStep = async () => { await act(async () => { fireEvent.click(stepButton(step(2))); }); };
  /** Opens step 2 on step 1's result, and presses until it was ordered once with no answer. */
  async function loseTheAnswer() {
    api.runs = [sheetRun()];
    api.quoteIds = ['price-1', 'price-2'];
    api.startFails = ['lost'];
    const view = show();
    fireEvent.click(await screen.findByTestId('tools-result'));
    await waitFor(() => expect(stepButton(step(2)).disabled).toBe(false));
    await pressStep();
    await step(2).findByTestId('tools-confirm');
    await pressStep();
    expect(api.started).toHaveLength(1);
    return view;
  }

  it('is the same order when it is pressed again, and says so', async () => {
    await loseTheAnswer();
    expect(screen.getByText(AGAIN)).toBeTruthy();
    while (api.started.length < 2) await pressStep();
    expect(api.started.map(body => body.quoteId)).toEqual(['price-1', 'price-1']);
    expect(screen.queryByText(AGAIN)).toBeNull();
  });

  it('is still the same order after the tool was closed and opened again', async () => {
    const view = await loseTheAnswer();
    view.unmount();
    show();
    fireEvent.click(await screen.findByTestId('tools-result'));
    await waitFor(() => expect(stepButton(step(2)).disabled).toBe(false));
    await pressStep();
    expect(screen.getByText(AGAIN)).toBeTruthy();
    while (api.started.length < 2) await pressStep();
    expect(api.started.map(body => body.quoteId)).toEqual(['price-1', 'price-1']);
  });

  it('is another order, priced afresh, once a setting changed', async () => {
    await loseTheAnswer();
    fireEvent.change(step(2).getByRole('combobox'), { target: { value: '7' } });
    expect(screen.queryByText(AGAIN)).toBeNull();
    await pressStep();
    expect(api.started).toHaveLength(1);
    await pressStep();
    expect(api.started[1]).toMatchObject({ quoteId: 'price-2', inputs: { frames: '7' } });
  });

  it('sends the user to the results first when the daemon no longer knows the price', async () => {
    await loseTheAnswer();
    api.startFails = ['forgot'];
    await pressStep();
    expect(screen.getByText(/Look at your results before you pay again/)).toBeTruthy();
    // Paying again is a new order now, so it needs its own price and its own yes.
    await pressStep();
    expect(api.started).toHaveLength(2);
    expect(step(2).getByTestId('tools-confirm')).toBeTruthy();
    expect(api.quoted).toHaveLength(2);
  });

  it('asks for a new price instead of sending one that has run out', async () => {
    api.runs = [sheetRun()];
    show();
    fireEvent.click(await screen.findByTestId('tools-result'));
    await waitFor(() => expect(stepButton(step(2)).disabled).toBe(false));
    await pressStep();
    await step(2).findByTestId('tools-confirm');
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('3000-01-01T00:00:00.000Z'));
    try { await pressStep(); } finally { vi.mocked(Date.now).mockRestore(); }
    expect(api.started).toEqual([]);
    expect(step(2).queryByTestId('tools-confirm')).toBeNull();
  });
});

describe('a Tools result opened in its detail', () => {
  const modelRun = () => sheetRun({ id: 'run-model', recipeId: 'model-from-image', surface: 'model3d', inputs: { image: 'references/abc.png', name: 'chest' },
    candidates: [{ id: 'm1', index: 0, stagedFiles: [{ role: 'primary', ref: 'C:/data/recipe-runs/run-model/m1/primary.bin', mime: 'application/octet-stream' }], checks: [] }] });
  async function openDetail() {
    api.runs = [modelRun()];
    render(<I18nProvider initial="en"><ToolWorkspace tool={modelFromImage} recipes={[modelFromImage]} projectId={null} files={[]} games={[{ id: 'p1', name: 'Game' }]}
      onBack={vi.fn()} onOpenAccount={vi.fn()} onFilesChanged={vi.fn()} onOpenFile={vi.fn()} /></I18nProvider>);
    await waitFor(() => expect(screen.getByRole('heading', { name: '3D model from image' })).toBeTruthy());
    expect((screen.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByTestId('tools-result'));
    fireEvent.click(await screen.findByTestId('tools-open-result'));
    await screen.findByTestId('generate-edit');
  }

  it('Edit puts what made the result back into the tool', async () => {
    await openDetail();
    await act(async () => { fireEvent.click(screen.getByTestId('generate-edit')); });
    await waitFor(() => expect((screen.getByTestId('tools-run') as HTMLButtonElement).disabled).toBe(false));
    expect(api.quoted).toEqual([]);
  });

  it('Generate again prices the same request and waits for the user to confirm it', async () => {
    await openDetail();
    await act(async () => { fireEvent.click(screen.getByTestId('generate-again')); });
    const confirm = await screen.findByTestId('tools-confirm');
    expect(api.quoted).toEqual([expect.objectContaining({ recipeId: 'model-from-image', inputs: { image: 'references/abc.png', name: 'chest' } })]);
    expect(api.started).toEqual([]);
    await act(async () => { fireEvent.click(confirm); });
    expect(api.started).toEqual([expect.objectContaining({ recipeId: 'model-from-image', quoteId: QUOTE_ID, inputs: { image: 'references/abc.png', name: 'chest' } })]);
  });
});

describe('the Tools page', () => {
  function page(toolId?: string) {
    render(<I18nProvider initial="en"><ToolsPage toolId={toolId} games={[]} onOpenAccount={vi.fn()} /></I18nProvider>);
  }

  it('waits until a tool opens to list the selected game’s files', async () => {
    api.recipes = [walkSheet, walk];
    localStorage.setItem('pixo:generate:game', 'gallery-game');
    try {
      const tools = (toolId?: string) => <I18nProvider initial="en">
        <ToolsPage toolId={toolId} games={[{ id: 'gallery-game', name: 'Game' }]} onOpenAccount={vi.fn()} />
      </I18nProvider>;
      const files = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/projects/gallery-game/files');
      const view = render(tools());
      await screen.findByTestId('tools-card');
      expect(files()).toHaveLength(0);
      view.rerender(tools(walkSheet.id));
      await screen.findByTestId('tools-workspace');
      expect(files()).toHaveLength(1);
    } finally {
      localStorage.removeItem('pixo:generate:game');
    }
  });

  it('says the gallery could not load and reads it again on request', async () => {
    api.recipesDown = true;
    page();
    const problem = await screen.findByRole('alert');
    expect(problem.textContent).toContain('Could not load the tools.');
    expect(screen.queryByText('Loading tools…')).toBeNull();
    api.recipesDown = false;
    api.recipes = [walkSheet, walk];
    await act(async () => { fireEvent.click(within(problem).getByRole('button', { name: 'Try again' })); });
    expect(await screen.findByTestId('tools-card')).toBeTruthy();
  });

  it('opening a tool directly says the list failed, not that the tool does not exist', async () => {
    api.recipesDown = true;
    page('sprite-walk-sheet-8dir');
    const problem = await screen.findByRole('alert');
    expect(problem.textContent).toContain('Could not load the tools.');
    expect(screen.queryByText('This tool is not available.')).toBeNull();
    api.recipesDown = false;
    api.recipes = [walkSheet, walk];
    await act(async () => { fireEvent.click(within(problem).getByRole('button', { name: 'Try again' })); });
    expect(await screen.findByTestId('tools-workspace')).toBeTruthy();
  });

  it('says a tool is not available only after the list was read', async () => {
    api.recipes = [walkSheet];
    page('no-such-tool');
    expect((await screen.findByRole('alert')).textContent).toBe('This tool is not available.');
  });
});
