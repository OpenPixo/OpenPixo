import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecipeRun, RecipeRunQuote, RecipeRunRequest } from '@openpixo/contracts';
import { refreshOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { quoteStudioRun, startStudioRun, StudioRequestError } from '../../providers/studio';

/**
 * Where one priced start stands. `key` names the button that asked, so only it shows the state.
 * - `working`: pricing or starting.
 * - `confirm`: the run costs credits; nothing is spent until the user presses again.
 * - `short`: not enough credits for it.
 * - `noModel`: nothing set up can make it.
 */
export type PricedStart =
  | { kind: 'idle' }
  | { kind: 'working'; key: string }
  | { kind: 'confirm'; key: string; credits: number; request: RecipeRunRequest }
  | { kind: 'short'; key: string; credits?: number | undefined }
  | { kind: 'noModel'; key: string };

/**
 * A tool's step buttons: each click prices the run first (`…/recipe-runs/quote`). A free run
 * (a local tool, or the user's own key) starts at once; a paid one waits for a second click on
 * the price it showed, the way a next step on a 生成 result does. Every paid step is its own click.
 */
export function usePricedStart(projectId: string | null, onStarted: (run: RecipeRun, key: string) => void) {
  const [state, setState] = useState<PricedStart>({ kind: 'idle' });
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const fail = useCallback((key: string, cause: unknown) => {
    if (!mounted.current) return;
    const code = cause instanceof StudioRequestError ? cause.code : undefined;
    if (code === 'INSUFFICIENT_CREDITS') { setState({ kind: 'short', key }); void refreshOpenPixoCredits(); return; }
    if (code === 'RECIPE_NO_MODEL') { setState({ kind: 'noModel', key }); return; }
    setState({ kind: 'idle' });
    setError(cause instanceof Error && cause.message.trim() ? cause.message : '');
  }, []);

  const start = useCallback(async (key: string, request: RecipeRunRequest) => {
    setState({ kind: 'working', key }); setError('');
    try {
      const run = await startStudioRun(projectId, request);
      if (!('candidates' in run)) throw new Error('A code recipe has no results here');
      if (request.quoteId) void refreshOpenPixoCredits();
      if (!mounted.current) return;
      setState({ kind: 'idle' });
      onStarted(run, key);
    } catch (cause) { fail(key, cause); }
  }, [projectId, onStarted, fail]);

  /** First click: price it. A confirmed price: start it. */
  const press = useCallback(async (key: string, request: RecipeRunRequest) => {
    if (state.kind === 'working') return;
    if (state.kind === 'confirm' && state.key === key) { await start(key, state.request); return; }
    setState({ kind: 'working', key }); setError('');
    try {
      const quote: RecipeRunQuote = await quoteStudioRun(projectId, request);
      if (!mounted.current) return;
      if (!quote.paid) { await start(key, request); return; }
      void refreshOpenPixoCredits();
      if (quote.available < quote.credits) { setState({ kind: 'short', key, credits: quote.credits }); return; }
      setState({ kind: 'confirm', key, credits: quote.credits, request: { ...request, quoteId: quote.quoteId } });
    } catch (cause) { fail(key, cause); }
  }, [state, projectId, start, fail]);

  /** The inputs changed: a price shown for the old ones no longer holds. */
  const reset = useCallback(() => { setState(current => current.kind === 'working' ? current : { kind: 'idle' }); setError(''); }, []);
  return { state, error, press, reset };
}
