import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecipeRun, RecipeRunQuote, RecipeRunRequest, RecipeRunResponse } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { refreshOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { orderKey, usePaidRequest, type PaidAnswers, type PaidOrder } from '../../hooks/usePaidRequest';
import { quoteStudioRun, startStudioRun, StudioRequestError } from '../../providers/studio';

/**
 * Where one priced start stands. `key` names the button that asked, so only it shows the state.
 * - `working`: pricing (`quote`) or starting (`start`).
 * - `confirm`: the user must review the cost or selected tool; nothing is spent until the user presses again on the same request.
 *   `again`: it was sent before and got no answer, so that press sends the same order and is paid for once.
 * - `short`: not enough credits for it. Carries the price and the balance when they were given.
 * - `noModel`: nothing set up can make it.
 */
export type PricedStart =
  | { kind: 'idle' }
  | { kind: 'working'; key: string; phase: 'quote' | 'start' }
  | { kind: 'confirm'; key: string; quote: RecipeRunQuote; request: RecipeRunRequest; again?: boolean }
  | { kind: 'short'; key: string; credits?: number | undefined; available?: number | undefined }
  | { kind: 'noModel'; key: string };

type PaidRunQuote = Extract<RecipeRunQuote, { paid: true }>;

/** What a request asks for, without its quote: two that ask for the same run are the same order. */
function asked(request: RecipeRunRequest): Omit<RecipeRunRequest, 'quoteId' | 'selectionId'> {
  const { quoteId: _quote, selectionId: _selection, ...rest } = request;
  return rest;
}
const requestKey = (request: RecipeRunRequest): string => orderKey(asked(request));
/** The daemon holds the price and starts one run per quote, so the quote is the order's number and fixes what it costs. */
const orderOf = (projectId: string | null, request: RecipeRunRequest): PaidOrder => ({ what: { kind: 'recipe-run', projectId, request: asked(request) }, price: null });

const codeOf = (error: unknown): string | undefined => error instanceof StudioRequestError ? error.code : undefined;
const quoteRefused = (error: unknown): boolean => ['RECIPE_QUOTE_UNKNOWN', 'RECIPE_QUOTE_MISMATCH'].includes(codeOf(error) ?? '');
/** The daemon names a code whenever it decided something. It refuses a quote it forgot, which a restart makes it do. */
const ANSWERS: PaidAnswers = { unanswered: error => codeOf(error) === undefined, numberRefused: quoteRefused };

/**
 * The price waiting for confirmation on this button, only while it was quoted for exactly this
 * request: another candidate, input, count or style is a different run and needs its own price.
 */
export function confirmedPrice(state: PricedStart, key: string, request: RecipeRunRequest | null): Extract<PricedStart, { kind: 'confirm' }> | null {
  return state.kind === 'confirm' && state.key === key && request !== null && requestKey(state.request) === requestKey(request) ? state : null;
}

/** Preserve the daemon's binding to the chosen tool and the exact files it checked. */
function withSelection(request: RecipeRunRequest, quote: Extract<RecipeRunQuote, { paid: false }>): RecipeRunRequest {
  return quote.selectionId ? { ...request, selectionId: quote.selectionId } : request;
}

/**
 * 生成, tools, result actions and Full form all ask the daemon to select a route before starting.
 * Local steps start immediately. A charge, selected external tool or style needs confirmation,
 * and the second click buys only the request that was priced: a price answer that arrives after
 * `reset` (the inputs changed) is dropped, and a press on a changed request asks for a new price.
 */
export function usePricedStart(projectId: string | null, onStarted: (run: RecipeRun, key: string) => void, {
  validateQuote,
  startsAtOnce = quote => !quote.paid && !quote.styleReference && !quote.selectionId,
}: {
  /** What is wrong with a price that came back, in words for the user. */
  validateQuote?: (quote: RecipeRunQuote, request: RecipeRunRequest) => string | undefined;
  /** True when the user knew everything the price says before pressing: the same press then starts it. */
  startsAtOnce?: (quote: RecipeRunQuote) => boolean;
} = {}) {
  const { t } = useI18n();
  const [state, setState] = useState<PricedStart>({ kind: 'idle' });
  const [error, setError] = useState('');
  /** The message is about an earlier press that may have gone through, not a failure. */
  const [unsure, setUnsure] = useState(false);
  const { pay, unanswered } = usePaidRequest<PaidRunQuote>(ANSWERS);
  const mounted = useRef(true);
  /** Counts price requests; an answer counts only while its number is still the latest. */
  const tickets = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  /** `otherwise`: what the button offers after a failure that has no state of its own. */
  const fail = useCallback((key: string, cause: unknown, otherwise: PricedStart = { kind: 'idle' }) => {
    if (!mounted.current) return;
    const code = codeOf(cause);
    if (code === 'INSUFFICIENT_CREDITS') { setState({ kind: 'short', key }); void refreshOpenPixoCredits(); return; }
    if (code === 'RECIPE_NO_MODEL') { setState({ kind: 'noModel', key }); return; }
    setState(otherwise);
    setUnsure(false);
    setError(quoteRefused(cause) ? t('studio.quoteChanged')
      : cause instanceof Error && cause.message.trim() ? cause.message : t('generate.failed'));
  }, [t]);

  /** Starts what was reviewed. A paid run goes out as one order, however often it is pressed. */
  const start = useCallback(async (key: string, request: RecipeRunRequest, quote: RecipeRunQuote) => {
    const ticket = tickets.current;
    setState({ kind: 'working', key, phase: 'start' }); setError('');
    const began = (run: RecipeRunResponse) => {
      if (!mounted.current) return;
      if (!('candidates' in run)) { fail(key, new Error('A code recipe has no results here')); return; }
      setState({ kind: 'idle' });
      onStarted(run, key);
    };
    if (!quote.paid) {
      try { began(await startStudioRun(projectId, request)); } catch (cause) { fail(key, cause); }
      return;
    }
    const result = await pay(orderOf(projectId, request), number => startStudioRun(projectId, { ...request, quoteId: number }), quote);
    if (result.kind === 'paid') { began(result.value); return; }
    if (result.kind === 'running' || !mounted.current) return;
    if (result.kind === 'expired') { setState({ kind: 'idle' }); setUnsure(false); setError(t('studio.quoteChanged')); return; }
    // Once the inputs changed the button is for another run, and this one's price is not offered there.
    const again: PricedStart = ticket === tickets.current ? { kind: 'confirm', key, quote, request, again: true } : { kind: 'idle' };
    if (result.kind === 'refused') fail(key, result.error, result.earlier === 'open' ? again : undefined);
    else setState(again);
    // Nothing on screen can send that order again, so all there is to do is look for what it made.
    if (result.kind === 'unanswered' ? again.kind === 'idle' : result.earlier === 'lost') { setUnsure(true); setError(t('pay.lookFirst')); }
  }, [projectId, onStarted, fail, pay, t]);

  /** Prices `request` afresh: confirmation covers credit charges, tool selection and automatic picture reuse. */
  const price = useCallback(async (key: string, request: RecipeRunRequest) => {
    const ticket = ++tickets.current;
    setError('');
    // This very run was sent and never answered: another price would be another order, so the old one is offered again.
    const open = unanswered(orderOf(projectId, request))?.quote;
    if (open) { setState({ kind: 'confirm', key, quote: open, request: { ...request, quoteId: open.quoteId }, again: true }); return; }
    setState({ kind: 'working', key, phase: 'quote' });
    try {
      const quote: RecipeRunQuote = await quoteStudioRun(projectId, request);
      if (!mounted.current || ticket !== tickets.current) return;
      const problem = validateQuote?.(quote, request);
      if (problem) { setState({ kind: 'idle' }); setUnsure(false); setError(problem); return; }
      if (quote.paid) void refreshOpenPixoCredits();
      if (quote.paid && quote.available < quote.credits) { setState({ kind: 'short', key, credits: quote.credits, available: quote.available }); return; }
      const chosen = quote.paid ? { ...request, quoteId: quote.quoteId } : withSelection(request, quote);
      if (startsAtOnce(quote)) await start(key, chosen, quote);
      else setState({ kind: 'confirm', key, quote, request: chosen });
    } catch (cause) { if (ticket === tickets.current) fail(key, cause); }
  }, [projectId, start, fail, validateQuote, startsAtOnce, unanswered]);

  /** First click: price it. A press on the very request whose price is showing: start it. */
  const press = useCallback(async (key: string, request: RecipeRunRequest) => {
    if (state.kind === 'working') return;
    const confirmed = confirmedPrice(state, key, request);
    if (confirmed) { await start(key, confirmed.request, confirmed.quote); return; }
    await price(key, request);
  }, [state, start, price]);

  /** A price shown, or on its way, no longer holds. A start under way goes on, and a message stays. */
  const dropPrice = useCallback(() => {
    tickets.current += 1;
    setState(current => current.kind === 'working' && current.phase === 'start' ? current : { kind: 'idle' });
  }, []);
  /** The inputs changed: neither the price nor the message for the old ones holds. */
  const reset = useCallback(() => { dropPrice(); setError(''); }, [dropPrice]);
  return { state, error, unsure, press, price, dropPrice, reset };
}
