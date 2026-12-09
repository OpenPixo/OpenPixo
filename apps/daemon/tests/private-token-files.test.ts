// Credential files (MCP OAuth client cache, MCP tokens, xAI tokens) must be
// created owner-only from the first byte. POSIX permission bits cannot be
// observed on Windows, so this spec records the flags and mode each writer
// hands to the file system and checks that a failed replace leaves no
// plaintext temporary behind.
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsSpy = vi.hoisted(() => ({
  writes: [] as Array<{ file: string; options: unknown }>,
  chmods: [] as Array<{ file: string; mode: unknown }>,
  failNextRename: false,
  /** Report files as 0644, the way an older build left them under a 022 umask. */
  looseUnder: null as string | null,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const writeFile: typeof actual.writeFile = async (file, data, options) => {
    fsSpy.writes.push({ file: String(file), options });
    return actual.writeFile(file, data, options);
  };
  const rename: typeof actual.rename = async (from, to) => {
    if (fsSpy.failNextRename) {
      fsSpy.failNextRename = false;
      throw Object.assign(new Error('injected rename failure'), { code: 'EIO' });
    }
    return actual.rename(from, to);
  };
  const stat = (async (file: Parameters<typeof actual.stat>[0]) => {
    const info = await actual.stat(file);
    if (fsSpy.looseUnder != null && String(file).startsWith(fsSpy.looseUnder)) {
      return Object.assign(info, { mode: 0o100644 });
    }
    return info;
  }) as typeof actual.stat;
  const chmod: typeof actual.chmod = async (file, mode) => {
    fsSpy.chmods.push({ file: String(file), mode });
    return actual.chmod(file, mode);
  };
  const overrides = { writeFile, rename, stat, chmod };
  return { ...actual, ...overrides, default: { ...actual, ...overrides } };
});

import { getOrRegisterClient } from '../src/mcp-oauth.js';
import { getToken, setToken } from '../src/mcp-tokens.js';
import { getXAIToken, setXAIToken } from '../src/integrations/xai-tokens.js';

const authServer = {
  issuer: 'https://auth.example.test',
  authorization_endpoint: 'https://auth.example.test/authorize',
  token_endpoint: 'https://auth.example.test/token',
  registration_endpoint: 'https://auth.example.test/register',
};

let registrations = 0;
const registerFetch = (async () => new Response(
  JSON.stringify({ client_id: `client-${++registrations}`, client_secret: 'dynamic-secret' }),
  { status: 201, headers: { 'content-type': 'application/json' } },
)) as unknown as typeof fetch;

const writers: Array<[string, (dataDir: string) => Promise<unknown>]> = [
  ['MCP OAuth client cache', (dataDir) => getOrRegisterClient(dataDir, authServer, `https://app.example.test/cb/${registrations}`, registerFetch)],
  ['MCP tokens', (dataDir) => setToken(dataDir, 'server', { accessToken: 'secret', tokenType: 'Bearer', savedAt: Date.now() })],
  ['xAI tokens', (dataDir) => setXAIToken(dataDir, { accessToken: 'secret', tokenType: 'Bearer', savedAt: Date.now() })],
];

describe('credential files are private from the first write', () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), 'pixo-private-files-'));
    fsSpy.writes.length = 0;
    fsSpy.chmods.length = 0;
    fsSpy.failNextRename = false;
    fsSpy.looseUnder = null;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(dataDir, { recursive: true, force: true });
  });

  it.each(writers)('%s: creates its file exclusively with owner-only mode', async (_name, write) => {
    await write(dataDir);
    const ours = fsSpy.writes.filter(({ file }) => file.startsWith(dataDir));
    expect(ours.length).toBeGreaterThan(0);
    for (const { options } of ours) {
      expect(options).toMatchObject({ mode: 0o600, flag: 'wx' });
    }
    expect((await readdir(dataDir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it.each(writers)('%s: removes the plaintext temporary when the replace fails', async (_name, write) => {
    fsSpy.failNextRename = true;
    await expect(write(dataDir)).rejects.toThrow(/injected rename failure/);
    expect((await readdir(dataDir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it.each([
    ['MCP OAuth client cache', 'mcp-oauth-clients.json', (dataDir: string) => getOrRegisterClient(dataDir, authServer, 'https://app.example.test/cb/existing', registerFetch)],
    ['MCP tokens', 'mcp-tokens.json', (dataDir: string) => getToken(dataDir, 'server')],
    ['xAI tokens', 'xai-tokens.json', (dataDir: string) => getXAIToken(dataDir)],
  ] as const)('%s: narrows an existing group/world-readable file to 0600 on POSIX when read', async (_name, fileName, read) => {
    const file = path.join(dataDir, fileName);
    await writeFile(file, JSON.stringify({
      clients: [{ authServerIssuer: authServer.issuer, redirectUri: 'https://app.example.test/cb/existing', clientId: 'old', clientSecret: 'old-secret' }],
      servers: { server: { accessToken: 'old', tokenType: 'Bearer', savedAt: 1 } },
      token: { accessToken: 'old', tokenType: 'Bearer', savedAt: 1 },
    }));
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }));
    fsSpy.looseUnder = dataDir;
    await read(dataDir);
    expect(fsSpy.chmods).toEqual([{ file, mode: 0o600 }]);
  });
});
