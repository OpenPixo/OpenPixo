// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeCandidate, RecipeRun, RecipeSummary } from '@openpixo/contracts';
import { I18nProvider } from '../../src/i18n';
import { ResultDetail } from '../../src/components/generate/ResultDetail';
import { resetOpenPixoAccountStoreForTests } from '../../src/hooks/useOpenPixoAccount';
import { forgetPaidRequestsForTests } from '../../src/hooks/usePaidRequest';

// A paid next step is priced, then confirmed. If the user moved to another result while the
// price was on its way, the late price used to turn into a confirm button for the result they
// had left: confirming spent credits on result 1 while result 2 was on screen.
const QUOTE_ID = '0b7c1f9e-6a3d-4a8e-9f1b-2c3d4e5f6a7b';
const candidate = (id: string, index: number): RecipeCandidate => ({ id, index, checks: [],
  stagedFiles: [{ role: 'primary', ref: `C:/data/recipe-runs/run-1/${id}/primary.png`, mime: 'image/png' }] });
const run: RecipeRun = { id: 'run-1', projectId: 'p1', recipeId: 'image', recipeVersion: '0.1.0', surface: 'image', origin: 'user',
  inputs: { prompt: 'a slime', name: 'a_slime' }, model: { provider: 'openpixo', id: 'openpixo-image' }, status: 'ready',
  candidates: [candidate('c1', 0), candidate('c2', 1)], createdAt: 1_000, updatedAt: 1_000 };
const variations: RecipeSummary = { id: 'image-variations', title: 'Variations', description: '', version: '1.0.0', surface: 'image',
  category: 'character', engines: ['any'], requires: [], acts: { on: ['image'] } };

let quotes: Array<{ body: Record<string, unknown>; resolve: (response: Response) => void }>;
let started: Array<Record<string, unknown>>;
/** The next start reaches the daemon, but its answer never arrives. */
let loseAnswer: boolean;

beforeEach(() => {
  quotes = []; started = []; loseAnswer = false;
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    if (url.pathname === '/api/generate/quote') return new Promise<Response>(resolve => { quotes.push({ body, resolve }); });
    if (url.pathname === '/api/generate/runs' && init?.method === 'POST') {
      started.push(body);
      if (loseAnswer) { loseAnswer = false; return Promise.reject(new TypeError('Failed to fetch')); }
      return Promise.resolve(Response.json({ ...run, id: 'run-2', status: 'generating', candidates: [] }, { status: 202 }));
    }
    if (url.pathname === '/api/openpixo/credits') return Promise.resolve(Response.json({ available: 40, reserved: 0, subscription: null }));
    return Promise.resolve(Response.json({}, { status: 404 }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetOpenPixoAccountStoreForTests(); forgetPaidRequestsForTests(); });

function detail(shown: RecipeCandidate) {
  return <I18nProvider initial="en"><ResultDetail run={run} candidate={shown} title="a slime" games={[{ id: 'p1', name: 'Slime Game' }]}
    defaultGameId="p1" onBack={vi.fn()} onSaved={vi.fn(async () => {})} onOpenFile={vi.fn()} onAgain={vi.fn()} onEdit={vi.fn()}
    onPickCandidate={vi.fn()} actions={[variations]} onActionStarted={vi.fn()} /></I18nProvider>;
}
const paidQuote = () => Response.json({ paid: true, quoteId: QUOTE_ID, model: { provider: 'openpixo', id: 'openpixo-image' },
  credits: 6, available: 40, count: 1 });
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });

describe('ResultDetail paid next step', () => {
  it('drops a price that arrives after the user moved to another result', async () => {
    const view = render(detail(run.candidates[0]!));
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    expect(quotes).toHaveLength(1);
    expect(quotes[0]!.body).toMatchObject({ sourceCandidate: { candidateId: 'c1' } });

    view.rerender(detail(run.candidates[1]!));
    quotes[0]!.resolve(paidQuote());
    await settle();

    expect(screen.queryByTestId('generate-action-confirm')).toBeNull();
    expect(started).toEqual([]);
  });

  it('discloses the auto reference and pins the chosen tool before starting a variation', async () => {
    render(detail(run.candidates[0]!));
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    quotes[0]!.resolve(Response.json({ paid: false, model: { provider: 'example', id: 'image' }, count: 1,
      selectionId: QUOTE_ID, styleReference: 'art/guide.png' }));
    await settle();
    expect(started).toEqual([]);
    expect(screen.getByText(/art\/guide\.png/)).toBeTruthy();
    expect(screen.getByText(/This version has not been verified end to end/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('generate-action-confirm'));
    await settle();
    expect(started).toEqual([{ ...quotes[0]!.body, selectionId: QUOTE_ID }]);
  });

  it('does not start a new own-tool route until the user sees the selected model', async () => {
    render(detail(run.candidates[0]!));
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    quotes[0]!.resolve(Response.json({ paid: false, selectionId: QUOTE_ID, model: { provider: 'own', id: 'example-edit' }, count: 1 }));
    await settle();
    expect(started).toEqual([]);
    expect(screen.getByText(/example-edit/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('generate-action-confirm'));
    await settle();
    expect(started).toEqual([{ ...quotes[0]!.body, selectionId: QUOTE_ID }]);
  });

  it('confirms and spends only on the result that is shown', async () => {
    const view = render(detail(run.candidates[0]!));
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    view.rerender(detail(run.candidates[1]!));
    quotes[0]!.resolve(paidQuote());
    await settle();

    // Asking again on result 2 prices and confirms result 2.
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    expect(quotes[1]!.body).toMatchObject({ sourceCandidate: { candidateId: 'c2' } });
    quotes[1]!.resolve(paidQuote());
    await settle();
    fireEvent.click(screen.getByTestId('generate-action-confirm'));
    await settle();
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ recipeId: 'image-variations', quoteId: QUOTE_ID, sourceCandidate: { runId: 'run-1', candidateId: 'c2' } });
  });

  it('sends the same order when its answer is lost and it is pressed again, even after looking at another result', async () => {
    const view = render(detail(run.candidates[0]!));
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    quotes[0]!.resolve(paidQuote());
    await settle();
    loseAnswer = true;
    fireEvent.click(screen.getByTestId('generate-action-confirm'));
    await settle();
    expect(screen.getByText(/you will not be charged twice/)).toBeTruthy();

    // Result 2 has not been ordered, so nothing about result 1 is said there.
    view.rerender(detail(run.candidates[1]!));
    await settle();
    expect(screen.queryByText(/you will not be charged twice/)).toBeNull();
    view.rerender(detail(run.candidates[0]!));
    await settle();
    fireEvent.click(screen.getByTestId('generate-action'));
    await settle();
    expect(quotes).toHaveLength(1);
    fireEvent.click(screen.getByTestId('generate-action-confirm'));
    await settle();
    expect(started).toHaveLength(2);
    expect(started[1]).toEqual(started[0]);
  });
});
