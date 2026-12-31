import { afterEach, expect, it, vi } from 'vitest';
import { mediaPainter, PaintFailed } from '../../../src/game/picture/painter.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('lets an edit be asked for again by itself only where that costs nothing and can help', async () => {
  const failed = async (model: string, state: object) => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(state), { status: 200 }));
    const painter = mediaPainter({ base: 'http://127.0.0.1:1', projectId: 'p', model, headers: {}, agent: true });
    return painter.finished('task', Date.now() + 1000).then(() => null, (error: unknown) => error as PaintFailed);
  };
  const passing = { status: 'failed', error: { message: 'It could not start.', retryable: true } };
  expect(await failed('codex-image', passing)).toMatchObject({ message: 'It could not start.', again: true });
  expect(await failed('codex-image', { status: 'interrupted' })).toMatchObject({ again: true });
  // The same words would be refused again.
  expect(await failed('codex-image', { status: 'failed', error: { message: 'Refused.', retryable: false } })).toMatchObject({ again: false });
  // Paid by the picture, and nobody knows whether the first try was charged.
  expect(await failed('some-paid-model', passing)).toBeInstanceOf(PaintFailed);
  expect(await failed('some-paid-model', passing)).toMatchObject({ again: false });
});
