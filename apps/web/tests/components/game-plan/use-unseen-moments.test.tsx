// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUnseenMoments } from '../../../src/components/game-plan/useUnseenMoments';
import { planView } from '../../helpers/game-plan';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ready = () => { const view = planView(); return { ...view, stages: view.stages.map((stage) => (stage.id === 's3' ? { ...stage, state: 'ready' as const } : stage)) }; };

describe('what no playtest has seen of the finished stage', () => {
  it('is read once the stage is there to try, and again with the plan of the next turn', async () => {
    const read = vi.fn(async () => Response.json({ moments: [], tracked: true, currentStage: 3, unseen: ['The ritual'], unknown: [] }));
    vi.stubGlobal('fetch', read);
    const { result, rerender } = renderHook(({ view }) => useUnseenMoments('p 1', view), { initialProps: { view: planView() } });
    expect(result.current).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    rerender({ view: ready() });
    await waitFor(() => expect(result.current).toEqual(['The ritual']));
    expect(read).toHaveBeenCalledWith('/api/projects/p%201/game/moments', expect.anything());
    read.mockResolvedValue(Response.json({ moments: [], tracked: true, currentStage: 3, unseen: [], unknown: [] }));
    rerender({ view: ready() });
    await waitFor(() => expect(result.current).toEqual([]));
  });

  it('adds nothing when it cannot be read, as with an older app behind it', async () => {
    const read = vi.fn(async () => Response.json({ error: {} }, { status: 404 }));
    vi.stubGlobal('fetch', read);
    const { result } = renderHook(() => useUnseenMoments('p1', VIEW));
    await waitFor(() => expect(read).toHaveBeenCalled());
    expect(result.current).toEqual([]);
  });
});
const VIEW = ready();
