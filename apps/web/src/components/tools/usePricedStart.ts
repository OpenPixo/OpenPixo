import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecipeRun, RecipeRunQuote, RecipeRunRequest } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { refreshOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { quoteStudioRun, startStudioRun, StudioRequestError } from '../../providers/studio';

/**
 * Where one priced start stands. `key` names the button that asked, so only it shows the state.
 * - `working`: pricing (`quote`) or starting (`start`).
 * - `confirm`: the user must review the cost or selected tool; nothing is spent until the user presses again on the same request.
 * - `short`: not enough credits for it.
 * - `noModel`: nothing set up can make it.
 */
export type PricedStart =
  | { kind: 'idle' }
  | { kind: 'working'; key: string; phase: 'quote' | 'start' }
  | { kind: 'confirm'; key: string; quote: RecipeRunQuote; request: RecipeRunRequest }
  | { kind: 'short'; key: string; credits?: number | undefined }
  | { kind: 'noModel'; key: string };

/** A request as one string, keys sorted, without its quote: two requests that ask for the same run match. */
function requestKey(request: RecipeRunRequest): string {
  const { quoteId: _quote, selectionId: _selection, ...asked } = request;
  return JSON.stringify(asked, (_name, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : value);
}

/**
 * The price waiting for confirmation on this button, only while it was quoted for exactly this
 * request: another candidate, input, count or style is a different run and needs its own price.
 */
export function confirmedPrice(state: PricedStart, key: string, request: RecipeRunRequest | null): Extract<PricedStart, { kind: 'confirm' }> | null {
  return state.kind === 'confirm' && state.key === key && request !== null && requestKey(state.request) === requestKey(request) ? state : null;
}

/** Preserve the daemon's binding to the chosen tool and the exact files it checked. */
export function withSelection(request: RecipeRunRequest, quote: Extract<RecipeRunQuote, { paid: false }>): RecipeRunRequest {
  return quote.selectionId ? { ...request, selectionId: quote.selectionId } : request;
}

/**
 * Tools, result actions and Full form all ask the daemon to select a route before starting.
 * Local steps start immediately. A charge, selected external tool or style needs confirmation,
 * and the second click buys only the request that was priced: a price answer that arrives after
 * `reset` (the inputs changed) is dropped, and a press on a changed request asks for a new price.
 */
export function usePricedStart(projectId: string | null, onStarted: (run: RecipeRun, key: string) => void,
  validateQuote?: (quote: RecipeRunQuote, request: RecipeRunRequest) => string | undefined) {
  const { t } = useI18n();
  const [state, setState] = useState<PricedStart>({ kind: 'idle' });
  const [error, setError] = useState('');
  const mounted = useRef(true);
  /** Counts price requests; an answer counts only while its number is still the latest. */
  const asked = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const fail = useCallback((key: string, cause: unknown) => {
    if (!mounted.current) return;
    const code = cause instanceof StudioRequestError ? cause.code : undefined;
    if (code === 'INSUFFICIENT_CREDITS') { setState({ kind: 'short', key }); void refreshOpenPixoCredits(); return; }
    if (code === 'RECIPE_NO_MODEL') { setState({ kind: 'noModel', key }); return; }
    setState({ kind: 'idle' });
    setError(code === 'RECIPE_QUOTE_MISMATCH' || code === 'RECIPE_QUOTE_UNKNOWN' ? t('studio.quoteChanged')
      : cause instanceof Error && cause.message.trim() ? cause.message : t('generate.failed'));
  }, [t]);

  const start = useCallback(async (key: string, request: RecipeRunRequest) => {
    setState({ kind: 'working', key, phase: 'start' }); setError('');
    try {
      const run = await startStudioRun(projectId, request);
      if (!('candidates' in run)) throw new Error('A code recipe has no results here');
      if (request.quoteId) void refreshOpenPixoCredits();
      if (!mounted.current) return;
      setState({ kind: 'idle' });
      onStarted(run, key);
    } catch (cause) { fail(key, cause); }
  }, [projectId, onStarted, fail]);

  /** Prices `request` afresh: confirmation covers credit charges, tool selection and automatic picture reuse. */
  const price = useCallback(async (key: string, request: RecipeRunRequest) => {
    const ticket = ++asked.current;
    setState({ kind: 'working', key, phase: 'quote' }); setError('');
    try {
      const quote: RecipeRunQuote = await quoteStudioRun(projectId, request);
      if (!mounted.current || ticket !== asked.current) return;
      const problem = validateQuote?.(quote, request);
      if (problem) { setState({ kind: 'idle' }); setError(problem); return; }
      if (!quote.paid) {
        const selected = withSelection(request, quote);
        if (quote.styleReference || quote.selectionId) {
          setState({ kind: 'confirm', key, quote, request: selected });
        } else await start(key, selected);
        return;
      }
      void refreshOpenPixoCredits();
      if (quote.available < quote.credits) { setState({ kind: 'short', key, credits: quote.credits }); return; }
      setState({ kind: 'confirm', key, quote, request: { ...request, quoteId: quote.quoteId } });
    } catch (cause) { if (ticket === asked.current) fail(key, cause); }
  }, [projectId, start, fail, validateQuote]);

  /** First click: price it. A press on the very request whose price is showing: start it. */
  const press = useCallback(async (key: string, request: RecipeRunRequest) => {
    if (state.kind === 'working') return;
    const confirmed = confirmedPrice(state, key, request);
    if (confirmed) { await start(key, confirmed.request); return; }
    await price(key, request);
  }, [state, start, price]);

  /** The inputs changed: a price shown, or on its way, for the old ones no longer holds. A start under way goes on. */
  const reset = useCallback(() => {
    asked.current += 1;
    setState(current => current.kind === 'working' && current.phase === 'start' ? current : { kind: 'idle' });
    setError('');
  }, []);
  return { state, error, press, price, reset };
}
