import { PRODUCT_CLI_NAME } from '@openpixo/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { runStoreCli } from '../../src/store/cli.js';

vi.mock('../../src/daemon-url.js', () => ({ resolveDaemonUrl: async () => 'http://127.0.0.1:7456' }));
const originalExitCode = process.exitCode;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); process.exitCode = originalExitCode; });

it(`parses ${PRODUCT_CLI_NAME} store list --paid --json and uses the store catalog endpoint`, async () => {
  const result = { items: [{ name: 'openpixo/paid', pricing: { type: 'paid', credits: 300 } }] };
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(result), { status: 200 }));
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['list', '--paid', '--json']);
  expect(request.mock.calls[0]?.[0]).toBe('http://127.0.0.1:7456/api/store/catalog?pricing=paid');
  expect(JSON.parse(output.mock.calls[0]?.[0] as string)).toEqual(result);
});

it('splits an install version from a namespaced name and forwards the project', async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ name: 'openpixo/free', version: '1.2.0' }), { status: 200 }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['install', 'openpixo/free@1.2.0', '--project', 'game', '--json']);
  const [url, init] = request.mock.calls[0]! as unknown as [string, RequestInit];
  expect(url).toBe('http://127.0.0.1:7456/api/store/install');
  expect(JSON.parse(init.body as string)).toEqual({ name: 'openpixo/free', version: '1.2.0', projectId: 'game' });
});

it('falls back to PIXO_PROJECT_ID when --project is omitted on store install', async () => {
  vi.stubEnv('PIXO_PROJECT_ID', 'env-game');
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ name: 'openpixo/free', version: '1.0.0' }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['install', 'openpixo/free', '--json']);
  expect(JSON.parse(request.mock.calls[0]?.[1]?.body as string)).toEqual({ name: 'openpixo/free', projectId: 'env-game' });
  vi.unstubAllEnvs();
});

it('says where an asset pack went and where its descriptions are', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ name: 'openpixo/slime-monster-pack', pluginId: 'openpixo/slime-monster-pack',
    version: '1.0.0', projectId: 'game', folder: 'assets/packs/slime-monster-pack', files: 41, warnings: [] })));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['install', 'openpixo/slime-monster-pack', '--project', 'game']);
  expect(output).toHaveBeenCalledWith('Added openpixo/slime-monster-pack@1.0.0 to project game: assets/packs/slime-monster-pack (41 files). '
    + 'assets/packs/slime-monster-pack/PACK.md says what each image is for.');
});

it.each([false, true])('includes example prompts in store info (json=%s)', async (json) => {
  const item = { name: 'openpixo/sprite', version: '1.0.0', title: 'Sprite helper', description: 'Sprite workflow',
    license: 'Apache-2.0', requires: {}, examples: [{ title: 'Knight', prompt: 'Make a knight sprite.' }] };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(item)));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['info', item.name, ...(json ? ['--json'] : [])]);
  if (json) expect(JSON.parse(output.mock.calls[0]?.[0] as string).examples).toEqual(item.examples);
  else expect(output.mock.calls.flat().join('\n')).toContain('Examples:\nKnight\n  Make a knight sprite.');
});

it('keeps store list text output readable for free and paid items', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [
    { name: 'openpixo/free', version: '1.0.0', kind: 'skill', pricing: { type: 'free' }, tags: ['tools'] },
    { name: 'openpixo/paid', version: '1.0.0', kind: 'asset-pack', pricing: { type: 'paid', credits: 600 },
      coverUrl: '/api/store/items/openpixo%2Fpaid/cover' },
  ] })));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['list']);
  expect(output).toHaveBeenCalledWith('openpixo/free@1.0.0\tskill\tfree\nopenpixo/paid@1.0.0\tasset-pack\t600 credits');
});

it.each([false, true])('says a free item with a list price is free for a limited time (json=%s)', async json => {
  const result = { items: [
    { name: 'openpixo/otome', version: '1.0.0', kind: 'asset-pack', pricing: { type: 'free', sku: 'workshop.otome', listCredits: 200 } },
    { name: 'openpixo/free', version: '1.0.0', kind: 'asset-pack', pricing: { type: 'free', sku: 'workshop.free' } },
  ] };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(result)));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['list', ...(json ? ['--json'] : [])]);
  if (json) expect(JSON.parse(output.mock.calls[0]?.[0] as string).items[0].pricing).toEqual({ type: 'free', sku: 'workshop.otome', listCredits: 200 });
  else expect(output).toHaveBeenCalledWith('openpixo/otome@1.0.0\tasset-pack\tfree for a limited time (200 credits)\nopenpixo/free@1.0.0\tasset-pack\tfree');
});

/** The daemon: an item listed at `credits`, and what `answer` says to a purchase. */
function shop(answer: (body: Record<string, unknown>) => Response, credits = 600) {
  const request = vi.fn(async (url: string, init?: RequestInit) => url.endsWith('/api/store/purchase') ? answer(JSON.parse(init!.body as string))
    : Response.json({ name: 'openpixo/pixel-dungeon-kit', version: '1.0.0', pricing: { type: 'paid', credits } }));
  vi.stubGlobal('fetch', request);
  return request;
}
const bought = (request: ReturnType<typeof shop>) => request.mock.calls.filter(([url]) => url.endsWith('/api/store/purchase')).map(([, init]) => JSON.parse(init!.body as string));

it.each([false, true])('buys nothing when the price is not the listed or told one, and says the new price (json=%s)', async json => {
  const error = { error: { code: 'STORE_PRICE_CHANGED', message: 'This item now costs 750 credits. Nothing was charged.', details: { credits: 750 } } };
  const done = { name: 'openpixo/pixel-dungeon-kit', version: '1.0.0', creditsSpent: 750, balance: 250, entitlementId: 'e' };
  const request = shop(body => body.expectedCredits === 750 ? Response.json(done) : Response.json(error, { status: 409 }));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  await runStoreCli(['buy', 'openpixo/pixel-dungeon-kit', ...(json ? ['--json'] : [])]);
  // asked once, never again by itself at the new price
  expect(bought(request)).toEqual([{ name: 'openpixo/pixel-dungeon-kit', expectedCredits: 600 }]);
  expect(process.exitCode).toBe(1);
  if (json) expect(JSON.parse(output.mock.calls[0]?.[0] as string)).toEqual(error);
  else expect(errors).toHaveBeenCalledWith(`${error.error.message} To buy it at this price: ${PRODUCT_CLI_NAME} store buy openpixo/pixel-dungeon-kit --price 750`);

  process.exitCode = originalExitCode;
  request.mockClear();
  await runStoreCli(['buy', 'openpixo/pixel-dungeon-kit', '--price', '750', ...(json ? ['--json'] : [])]);
  // the told price needs no look at the catalogue
  expect(request.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:7456/api/store/purchase']);
  expect(bought(request)).toEqual([{ name: 'openpixo/pixel-dungeon-kit', expectedCredits: 750 }]);
  expect(process.exitCode).toBe(originalExitCode);
});

it.each(['-1', '1.5', 'six', ''])('asks nothing for a price of %j', async price => {
  const request = shop(() => Response.json({}));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await runStoreCli(['buy', 'openpixo/pixel-dungeon-kit', `--price=${price}`]);
  expect(request).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});

it('names no price for an agent, which may not buy', async () => {
  vi.stubEnv('PIXO_TOOL_TOKEN', 'agent-token');
  const request = shop(() => Response.json({ error: { code: 'FORBIDDEN', message: 'Only the user can spend credits on store items' } }, { status: 403 }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await runStoreCli(['buy', 'openpixo/pixel-dungeon-kit', '--price', '600']);
  expect(bought(request)).toEqual([{ name: 'openpixo/pixel-dungeon-kit' }]);
  expect(request).toHaveBeenCalledOnce();
});

it('shows why an item that is not in the catalogue cannot be bought', async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ error: { code: 'NOT_FOUND', message: 'Store item not found' } }, { status: 404 }));
  vi.stubGlobal('fetch', request);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  await runStoreCli(['buy', 'openpixo/none']);
  expect(errors).toHaveBeenCalledWith('Store item not found');
  expect(request).toHaveBeenCalledOnce();
  expect(process.exitCode).toBe(1);
});

it.each([false, true])('reports a failed store buy and exits non-zero (json=%s)', async json => {
  const error = { error: { code: 'STORE_PURCHASE_UNAVAILABLE', message: 'Buying Workshop items with credits opens soon.' } };
  const request = shop(() => Response.json(error, { status: 503 }));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  await runStoreCli(['buy', 'openpixo/pixel-dungeon-kit', '--version', '1.0.0', ...(json ? ['--json'] : [])]);
  expect(request.mock.calls[0]![0]).toBe('http://127.0.0.1:7456/api/store/items/openpixo%2Fpixel-dungeon-kit');
  const [url, init] = request.mock.calls[1]!;
  expect(url).toBe('http://127.0.0.1:7456/api/store/purchase');
  expect(init).toMatchObject({ method: 'POST', headers: { Origin: 'http://127.0.0.1:7456' } });
  expect(JSON.parse(init!.body as string)).toEqual({ name: 'openpixo/pixel-dungeon-kit', version: '1.0.0', expectedCredits: 600 });
  expect(process.exitCode).toBe(1);
  if (json) {
    expect(JSON.parse(output.mock.calls[0]?.[0] as string)).toEqual(error);
    expect(errors).not.toHaveBeenCalled();
  } else {
    expect(errors).toHaveBeenCalledWith(error.error.message);
    expect(output).not.toHaveBeenCalled();
  }
});

it.each([false, true])('formats a successful store purchase (json=%s)', async json => {
  const result = { name: 'openpixo/pixel-dungeon-kit', version: '1.0.0', creditsSpent: 600, balance: 400, entitlementId: 'test-entitlement' };
  const request = shop(() => Response.json(result));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['buy', result.name, ...(json ? ['--json'] : [])]);
  expect(bought(request)).toEqual([{ name: result.name, expectedCredits: 600 }]);
  if (json) expect(JSON.parse(output.mock.calls[0]?.[0] as string)).toEqual(result);
  else expect(output).toHaveBeenCalledWith('Purchased openpixo/pixel-dungeon-kit@1.0.0 for 600 credits. Balance: 400 credits.');
  expect(process.exitCode).toBe(originalExitCode);
});

it('includes the buy syntax in store usage', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runStoreCli(['--help']);
  expect(output.mock.calls[0]?.[0]).toContain(PRODUCT_CLI_NAME + ' store buy <name> [--version <v>] [--price <credits>] [--json]');
  expect(request).not.toHaveBeenCalled();
});
