import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hostActionScope } from '@openpixo/contracts';
import { userOnlyRefusal } from '../../src/http/agent-token-boundary.js';
import type { RouteRegistration } from '../../src/route-registration-guard.js';
import type { StartServerResult } from '../../src/server.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { ALLOWED_WHILE_PLANNING, WRITE_ROUTE_EXCEPTIONS } from './write-route-exceptions.js';

/**
 * Every route that can change something says who may call it: `HOST_ACTIONS`, `USER_ONLY_ROUTES`,
 * `projectCallerRoute` or a named exception. A route that says nothing fails here, because a forgotten check is
 * otherwise silent: the route simply works for an agent that should not reach it.
 */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE', 'ALL']);

/** Found by this list and not closed yet. Each fix takes its line out; nothing is ever added. */
const KNOWN_GAPS = new Set<string>([
  'POST /api/generate/runs/:runId/cancel',
  'POST /api/projects/:id/recipe-runs',
  'POST /api/projects/:id/recipe-runs/quote',
  'POST /api/projects/:id/recipe-runs/:runId/cancel',
  'PUT /api/projects/:id/art-style',
  'PUT /api/projects/:id/style-reference',
]);

const key = (route: RouteRegistration) => `${route.method} ${route.path}`;

/** A path the route answers, naming `projectId` wherever the route takes a project. */
function samplePath(route: RouteRegistration, projectId: string): string {
  const text = route.pattern ? route.pattern.source.replace(/^\^|\$$/gu, '').replaceAll('\\/', '/') : route.path;
  const sample = text
    .replace(/^(\/api\/projects\/|\/api\/online\/local\/)(?::[A-Za-z]+|\(\[\^\/\]\+\))/u, `$1${projectId}`)
    .replace(/\(\[\^\/\]\+\)|\(\.\+\)|\*splat|:[A-Za-z]+/gu, 'x');
  if (route.pattern && !route.pattern.test(sample)) throw new Error(`Give ${key(route)} a sample path this test can build`);
  return sample;
}

/** Whether the route's caller is checked where the code can see it: in a table or by the shared check. */
function isChecked(route: RouteRegistration, projectId: string): boolean {
  const method = route.method === 'ALL' ? 'POST' : route.method, path = samplePath(route, projectId);
  return route.projectCaller === true || userOnlyRefusal(method, path, true) !== null || hostActionScope(method, path, {}) !== null;
}

describe('who may call each write route', () => {
  let server: Server;
  let base = '';
  let inventory: RouteRegistration[] = [];
  let writes: RouteRegistration[] = [];
  const mine = `routes_${randomUUID()}`;
  const other = `routes_${randomUUID()}`;
  const planned = `routes_${randomUUID()}`;

  beforeAll(async () => {
    // Without a cloud address the account routes answer 503 before anyone's token is looked at. Nothing listens here.
    vi.stubEnv('PIXO_CLOUD_URL', 'http://127.0.0.1:9');
    vi.stubEnv('PIXO_CLOUD_ANON_KEY', 'test-key');
    vi.stubEnv('PIXO_CHARACTER_URL', 'http://127.0.0.1:9');
    const { startServer } = await import('../../src/server.js');
    const started = await startServer({ port: 0, returnServer: true }) as StartServerResult;
    server = started.server;
    base = started.url;
    inventory = started.routeInventory;
    writes = [...new Map(inventory.filter(route => WRITE_METHODS.has(route.method)).map(route => [key(route), route])).values()];
    for (const id of [mine, other]) {
      const created = await send('POST', '/api/projects', { id, name: id, metadata: { kind: 'other' }, skipDiscoveryBrief: true });
      expect(created.status, created.text).toBe(200);
    }
    // A new game starts with its plan unless the request skips it.
    const planning = await send('POST', '/api/projects', { id: planned, name: planned, metadata: { kind: 'other' } });
    expect(planning.text).toContain('"status":"planning"');
  }, 60_000);

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
    vi.unstubAllEnvs();
  });

  async function send(method: string, path: string, body: unknown, token?: string): Promise<{ status: number; text: string }> {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: base, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  }
  /** A route in a table may name its game in the body, so those are all sent one. */
  function sampleBody(route: RouteRegistration, projectId: string): unknown {
    const exception = WRITE_ROUTE_EXCEPTIONS[key(route)];
    return exception ? exception.body?.(projectId) ?? {} : { projectId };
  }
  const probe = (route: RouteRegistration, token: string, projectId = mine) =>
    send(route.method === 'ALL' ? 'POST' : route.method, samplePath(route, projectId), sampleBody(route, projectId), token);
  const namesGame = (route: RouteRegistration) => `${samplePath(route, mine)} ${JSON.stringify(sampleBody(route, mine))}`.includes(mine);
  const explained = (route: RouteRegistration) => WRITE_ROUTE_EXCEPTIONS[key(route)] !== undefined
    || isChecked(route, mine);
  /** Only a route that claims to refuse is sent a token. Calling any other would run it. */
  const refuses = (route: RouteRegistration) => explained(route) && WRITE_ROUTE_EXCEPTIONS[key(route)]?.kind !== 'open';

  it('sees every route the server really answers', () => {
    const app = server.listeners('request')[0] as unknown as { router: { stack: Array<{
      route?: { path: unknown; stack: Array<{ method?: string }> }; handle?: { stack?: unknown };
    }> } };
    const layers = app.router.stack;
    const real = layers.flatMap(layer => layer.route?.stack.map(handler => `${(handler.method ?? 'all').toUpperCase()} ${String(layer.route!.path)}`) ?? []);
    expect(real.length).toBeGreaterThan(300);
    const listed = new Set(inventory.map(key));
    expect(real.filter(route => !listed.has(route)), 'register routes with app.get, app.post and so on, so they are listed').toEqual([]);
    expect(layers.filter(layer => !layer.route && layer.handle?.stack).length, 'a mounted Router hides its routes from this list').toBe(0);
  });

  it('has an answer for every write route', () => {
    const unexplained = writes.filter(route => !explained(route) && !KNOWN_GAPS.has(key(route)));
    expect(unexplained.map(key), 'see "Who may call a write route" in apps/daemon/AGENTS.md').toEqual([]);
  });

  it('keeps no exception that a route no longer needs', () => {
    const listed = new Map(writes.map(route => [key(route), route]));
    const stale = [...Object.keys(WRITE_ROUTE_EXCEPTIONS), ...KNOWN_GAPS].filter(name => {
      const route = listed.get(name);
      return !route || isChecked(route, mine);
    });
    expect(stale).toEqual([]);
  });

  it('refuses a token that no longer works, on every write route that is not open to anyone', async () => {
    const expired = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: mine, ttlMs: 1, nowMs: Date.now() - 60_000 }).token;
    const answered: string[] = [];
    for (const route of writes) {
      if (!refuses(route)) continue;
      const answer = await probe(route, expired);
      if (answer.status !== 401 && answer.status !== 403) answered.push(`${key(route)} → ${answer.status} ${answer.text.slice(0, 160)}`);
    }
    expect(answered).toEqual([]);
  }, 60_000);

  it('refuses the token of another game, on every write route that names one', async () => {
    const foreign = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: other }).token;
    const answered: string[] = [];
    for (const route of writes) {
      if (!refuses(route) || !namesGame(route)) continue;
      const answer = await probe(route, foreign);
      if (answer.status !== 401 && answer.status !== 403) answered.push(`${key(route)} → ${answer.status} ${answer.text.slice(0, 160)}`);
    }
    expect(answered).toEqual([]);
  }, 60_000);

  it('holds an agent\'s writes until the user approves the plan', async () => {
    const listed = new Set(writes.map(key));
    expect(Object.keys(ALLOWED_WHILE_PLANNING).filter(name => !listed.has(name))).toEqual([]);
    const { token } = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: planned });
    const answered: string[] = [];
    for (const route of writes) {
      if (!refuses(route) || !namesGame(route) || ALLOWED_WHILE_PLANNING[key(route)]) continue;
      const answer = await probe(route, token, planned);
      if (answer.status !== 403 && answer.status !== 409) answered.push(`${key(route)} → ${answer.status} ${answer.text.slice(0, 160)}`);
    }
    expect(answered).toEqual([]);
  }, 60_000);

  it('refuses even a working token where an exception says the route is the user\'s', async () => {
    const own = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: mine }).token;
    const answered: string[] = [];
    for (const route of writes) {
      if (WRITE_ROUTE_EXCEPTIONS[key(route)]?.kind !== 'user') continue;
      const answer = await probe(route, own);
      if (answer.status !== 403) answered.push(`${key(route)} → ${answer.status} ${answer.text.slice(0, 160)}`);
    }
    expect(answered).toEqual([]);
  }, 60_000);
});
