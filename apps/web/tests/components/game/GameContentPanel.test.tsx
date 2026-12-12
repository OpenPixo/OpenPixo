// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createGameContent, type GameContentRequest } from '@openpixo/contracts';
import { I18nProvider } from '../../../src/i18n';
import { TuningPanel } from '../../../src/components/tuning/TuningPanel';
import { GameView } from '../../../src/components/panel/GameView';
import { checkpointsChanged } from '../../../src/components/checkpoints/client';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const originalHash = 'a'.repeat(64);
const savedHash = 'b'.repeat(64);
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const button = (name: string) => screen.getByRole('button', { name });
async function click(name: string) {
  await act(async () => { fireEvent.click(button(name)); });
}

async function mount(options: { viewerOnly?: boolean; conflict?: boolean; newFile?: boolean; gameView?: boolean; empty?: boolean } = {}) {
  const document = createGameContent();
  const items = document.tables.find(table => table.kind === 'items')!;
  items.columns = [{ key: 'id', type: 'string' }, { key: 'price', type: 'number' }];
  items.rows = [{ id: 'item-1', price: 5 }];
  if (options.empty) document.tables = [];
  const fileHash = options.newFile ? null : originalHash;
  const requests: GameContentRequest[] = [];
  const get = vi.fn(() => response({ document, fileHash, issues: [] }));
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/game/run')) return response({ status: 'idle' });
    if (String(url).endsWith('/game/tuning')) return response({ parameters: [], warnings: [] });
    if (String(url) !== '/api/projects/game/game/content') return response({}, 404);
    if (!init?.method || init.method === 'GET') return get();
    if (init.method !== 'POST') return response({}, 405);
    const request = JSON.parse(String(init.body)) as GameContentRequest;
    requests.push(request);
    const draft = structuredClone(request.document);
    const rows = draft.tables.find(table => table.kind === 'items')!.rows;
    if (request.action === 'replace' && options.conflict) return response({ error: { code: 'CONTENT_FILE_CHANGED' } }, 409);
    if (request.action === 'generate') rows.push({ id: 'generated', price: 12 });
    const simulation = request.action === 'simulate'
      ? { kind: 'items', trials: 1000, seed: 1, mean: 7, min: 5, max: 9, metric: 'Cost' } : undefined;
    const issues = rows[0]?.price === -1 ? [{ kind: 'items', row: 0, column: 'price', message: 'Price cannot be negative' }] : [];
    return response({ document: draft, fileHash: request.action === 'replace' && !issues.length ? savedHash : fileHash, issues, simulation });
  }));
  await act(async () => {
    render(<I18nProvider initial="en">{options.gameView
      ? <GameView projectId="game" hidden={false} controls={{ verifyAvailable: false, startRequest: null }}
          onOpenFileAtLine={vi.fn()} onRefreshFiles={vi.fn()} />
      : <TuningPanel projectId="game" onOpenFile={vi.fn()} viewerOnly={!!options.viewerOnly} />}</I18nProvider>);
  });
  expect(get).not.toHaveBeenCalled();
  if (options.gameView) await click('Tune');
  if (!options.viewerOnly) {
    await click('Game data');
    expect(get).toHaveBeenCalledTimes(1);
  }
  return requests;
}

it('opens game data from the Game view even when the engine exposes no individual parameters', async () => {
  await mount({ gameView: true });
  expect(screen.getByLabelText('id 1')).toHaveValue('item-1');
});

it('allows an empty valid content document to acquire its first table', async () => {
  const requests = await mount({ empty: true });
  await click('Add row');
  expect(screen.getByLabelText('id 1')).toHaveValue('');
  expect(requests).toEqual([]);
});

it('shows how starter kits select a row only for tables used one row at a time', async () => {
  await mount();
  expect(screen.getByText(/first row/i)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'cards' } });
  expect(screen.queryByText(/first row/i)).toBeNull();
});

it('retains a draft after a checkpoint restoration until the user confirms reload', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('id 1'), { target: { value: 'draft' } });
  act(() => checkpointsChanged('game', true));
  expect(button('Save changes')).toBeDisabled();
  expect(screen.getByLabelText('id 1')).toHaveValue('draft');
  await click('Reload');
  await click('Discard changes');
  expect(screen.getByLabelText('id 1')).toHaveValue('item-1');
  expect(screen.queryByText(/The file changed on disk/)).toBeNull();
});

it('keeps game data locked for a read-only workspace', async () => {
  await mount({ viewerOnly: true });
  expect(button('Game data')).toBeDisabled();
});

it('pastes typed rows and submits each explicit save with the latest file hash', async () => {
  const requests = await mount();
  fireEvent.paste(screen.getByLabelText('id 1'), { clipboardData: { getData: () => 'gem\t18\r\nberry\t3' } });
  expect(screen.getByLabelText('id 2')).toHaveValue('berry');
  expect(requests).toEqual([]);
  await click('Save changes');
  expect(requests[0]).toMatchObject({ action: 'replace', fileHash: originalHash });
  expect(requests[0]!.document.tables.find(table => table.kind === 'items')!.rows).toEqual([{ id: 'gem', price: 18 }, { id: 'berry', price: 3 }]);
  fireEvent.change(screen.getByLabelText('price 1'), { target: { value: '9' } });
  await click('Save changes');
  expect(requests[1]).toMatchObject({ action: 'replace', fileHash: savedHash });
});

it('previews generation and simulation locally in the draft until the user saves', async () => {
  const requests = await mount({ newFile: true });
  await click('Generate');
  expect(screen.getByLabelText('id 2')).toHaveValue('generated');
  await click('Simulate');
  expect(screen.getByText(/Cost.*mean 7/)).toBeInTheDocument();
  expect(requests.map(request => request.action)).toEqual(['generate', 'simulate']);
  expect(requests[1]!.document.tables.find(table => table.kind === 'items')!.rows).toHaveLength(2);
  await click('Save changes');
  expect(requests[2]).toMatchObject({ action: 'replace', fileHash: null });
});

it('displays validation issues and preserves the draft on a concurrent file change', async () => {
  const requests = await mount({ conflict: true });
  fireEvent.change(screen.getByLabelText('price 1'), { target: { value: '-1' } });
  await click('Validate');
  expect(screen.getByText(/Price cannot be negative/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('price 1'), { target: { value: '42' } });
  await click('Save changes');
  expect(screen.getByText(/The file changed on disk/)).toBeInTheDocument();
  expect((screen.getByLabelText('price 1') as HTMLInputElement).value).toBe('42');
  expect(requests.map(request => request.action)).toEqual(['validate', 'replace']);
  await click('Validate');
  expect(button('Save changes')).toBeDisabled();
  expect(button('Reload')).toBeEnabled();
  expect(screen.getByText(/The file changed on disk/)).toBeInTheDocument();
});
