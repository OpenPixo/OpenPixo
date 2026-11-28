import type { Express, NextFunction, Request, Response } from 'express';
import type { Spend, SpendGate } from './spend-confirmation.js';

/**
 * Every route that spends the user's credits or money without a page in between, and what
 * its confirm dialog says. A spend with no agent token that arrives while an agent run is
 * active waits for the user's yes in the app (`spend-confirmation.ts`); anything else
 * passes as before. Registered ahead of the routes, so the rule lives in one place and a
 * route cannot forget it.
 *
 * Credits come from what the user was shown: the store catalogue's price, or the answer of
 * the quote, brief or service read they came from, which this module remembers as it goes
 * out. When none is known the dialog says "the price you were shown".
 */

/** All a spend rule reads of a request, so the CLI can ask the same table. */
type SpendRequest = Pick<Request, 'path' | 'body'>;

interface SpendRoute {
  path: RegExp;
  /** The spend, or null when this request spends nothing (for example a run on the user's own tools). */
  spend(req: SpendRequest, prices: PriceMemory): Spend | null;
}

/** Prices the daemon handed out, by the id the spend names later. Bounded and short-lived. */
export class PriceMemory {
  private readonly entries = new Map<string, { credits: number; at: number }>();
  constructor(private readonly ttlMs = 60 * 60_000, private readonly max = 500) {}
  remember(key: string, credits: unknown): void {
    if (typeof credits !== 'number' || !Number.isFinite(credits) || credits < 0) return;
    this.entries.delete(key);
    this.entries.set(key, { credits, at: Date.now() });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value!);
  }
  get(key: string): number | null {
    const found = this.entries.get(key);
    if (!found) return null;
    if (Date.now() - found.at > this.ttlMs) { this.entries.delete(key); return null; }
    return found.credits;
  }
}

const body = (req: SpendRequest): Record<string, unknown> =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const projectFromPath = (req: SpendRequest): string | null => /^\/api\/projects\/([^/]+)\//u.exec(req.path)?.[1] ?? null;

export interface SpendHoldDeps {
  gate: SpendGate;
  /** The store's price for a paid item, by name. */
  storeCredits?: (name: string) => number | null;
}

export function spendRoutes(deps: SpendHoldDeps): readonly SpendRoute[] {
  return [
    { path: /^\/api\/store\/purchase\/?$/u, spend: (req) => {
      const name = text(body(req).name);
      return { kind: 'store-purchase', item: name, credits: name ? deps.storeCredits?.(name) ?? null : null };
    } },
    { path: /^\/api\/openpixo\/credits\/plan-change\/?$/u, spend: (req) => ({ kind: 'plan-change', item: text(body(req).sku) }) },
    { path: /^\/api\/characters\/briefs\/?$/u, spend: () => ({ kind: 'character-brief' }) },
    { path: /^\/api\/characters\/orders\/?$/u, spend: (req, prices) => {
      const brief = text(body(req).briefId);
      return { kind: 'character-order', credits: brief ? prices.get(`character-brief:${brief}`) : null };
    } },
    { path: /^\/api\/motion\/portraits\/?$/u, spend: () => ({ kind: 'motion-portrait' }) },
    { path: /^\/api\/motion\/jobs\/?$/u, spend: (req, prices) => ({ kind: 'motion-job', item: text(body(req).name), credits: prices.get('motion-service') }) },
    // Only a hosted request the user priced spends; their own provider keys do not go through here.
    { path: /^\/api\/projects\/[^/]+\/media\/generate\/?$/u, spend: (req, prices) => {
      const quote = text(body(req).quoteId);
      return quote ? { kind: 'media-generate', credits: prices.get(`media-quote:${quote}`), projectId: projectFromPath(req) } : null;
    } },
    { path: /^\/api\/projects\/[^/]+\/recipe-runs\/?$/u, spend: (req, prices) => {
      const quote = text(body(req).quoteId);
      return quote ? { kind: 'recipe-run', item: text(body(req).recipeId), credits: prices.get(`recipe-quote:${quote}`), projectId: projectFromPath(req) } : null;
    } },
    { path: /^\/api\/generate\/runs\/?$/u, spend: (req, prices) => {
      const quote = text(body(req).quoteId);
      return quote ? { kind: 'recipe-run', item: text(body(req).recipeId), credits: prices.get(`recipe-quote:${quote}`), projectId: text(body(req).projectId) } : null;
    } },
  ];
}

/** The spend a request would make, or null; the CLI asks this to know when to say the app will ask. */
export function spendFor(req: SpendRequest): Spend | null {
  const route = spendRoutes({ gate: { allow: async () => true, holding: () => false } }).find(entry => entry.path.test(req.path));
  return route?.spend(req, new PriceMemory()) ?? null;
}

/** The answers whose prices a later spend names, and the key each is remembered under. */
const PRICE_SOURCES: ReadonlyArray<{ method: string; path: RegExp; remember(answer: Record<string, unknown>, prices: PriceMemory): void }> = [
  { method: 'POST', path: /^\/api\/characters\/briefs\/?$/u, remember: (a, p) => { if (typeof a.briefId === 'string') p.remember(`character-brief:${a.briefId}`, a.credits); } },
  { method: 'GET', path: /^\/api\/motion\/service\/?$/u, remember: (a, p) => {
    const service = a.service && typeof a.service === 'object' ? a.service as Record<string, unknown> : null;
    if (service) p.remember('motion-service', service.price);
  } },
  { method: 'POST', path: /^\/api\/projects\/[^/]+\/media\/openpixo-quote\/?$/u, remember: (a, p) => { if (typeof a.quoteId === 'string') p.remember(`media-quote:${a.quoteId}`, a.credits); } },
  { method: 'POST', path: /^\/api\/(?:projects\/[^/]+\/recipe-runs|generate)\/quote\/?$/u, remember: (a, p) => { if (a.paid === true && typeof a.quoteId === 'string') p.remember(`recipe-quote:${a.quoteId}`, a.credits); } },
];

/** Registered ahead of the routes in the table. */
export function registerSpendHolds(app: Express, deps: SpendHoldDeps): PriceMemory {
  const prices = new PriceMemory();
  const routes = spendRoutes(deps);
  // `pixo` reads this before a spend, to say that the app will ask; it changes nothing.
  app.get('/api/spending/hold', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ holding: deps.gate.holding() });
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const source = PRICE_SOURCES.find(entry => entry.method === req.method && entry.path.test(req.path));
    if (source) {
      const json = res.json.bind(res);
      res.json = (answer: unknown) => {
        if (res.statusCode < 400 && answer && typeof answer === 'object') source.remember(answer as Record<string, unknown>, prices);
        return json(answer);
      };
    }
    if (req.method !== 'POST') { next(); return; }
    const route = routes.find(entry => entry.path.test(req.path));
    const spend = route?.spend(req, prices) ?? null;
    if (!spend) { next(); return; }
    deps.gate.allow(req, res, spend).then((allowed) => { if (allowed) next(); }, next);
  });
  return prices;
}
