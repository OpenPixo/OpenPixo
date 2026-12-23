import { randomUUID } from 'node:crypto';
import http, { type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toolTokenRegistry } from '../../src/tool-tokens.js';

/**
 * Routes only the user may call (review 2.5.1), and the API's answer to a page whose
 * name was rebound to this machine (review 2.13). An agent's token is refused outright;
 * the web UI and the user's own `pixo` never carry one, so their paths are unchanged.
 */
describe('what an agent\'s token cannot reach, at the daemon HTTP boundary', () => {
  let server: Server | undefined;
  let base = '';
  let projectId = '';
  let agent = '';

  beforeAll(async () => {
    const { startServer } = await import('../../src/server.js');
    const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: Server };
    server = started.server;
    base = started.url;
    projectId = `boundary_${randomUUID()}`;
    const created = await call('POST', '/api/projects', { id: projectId, name: 'Boundary game', metadata: { kind: 'other' }, skipDiscoveryBrief: true });
    expect(created.status, created.text).toBe(200);
    agent = toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId }).token;
  }, 60_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
  });

  /** A raw request, so the test controls the Host header (fetch does not let it). */
  function call(method: string, route: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
    const url = new URL(route, base);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const all: Record<string, string> = {
        Origin: base,
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) } : {}),
        ...headers,
      };
      // An empty value means "send no such header".
      for (const [name, value] of Object.entries(all)) if (value === '') delete all[name];
      const request = http.request(url, { method, headers: all }, (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { text += chunk; });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
      });
      request.on('error', reject);
      if (payload) request.write(payload);
      request.end();
    });
  }
  const asAgent = (token = agent) => ({ Authorization: `Bearer ${token}` });
  const foreign = () => toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId: 'another-game' }).token;
  const expired = () => toolTokenRegistry.mint({ runId: `run_${randomUUID()}`, projectId, ttlMs: 1, nowMs: Date.now() - 60_000 }).token;
  const refused = (answer: { status: number; text: string }) => {
    expect(answer.status, answer.text).toBe(403);
    expect(answer.text).toContain('FORBIDDEN');
  };

  it('refuses terminals, including one with a shell of the agent\'s choosing', async () => {
    refused(await call('POST', `/api/projects/${projectId}/terminals`, { shell: 'cmd.exe' }, asAgent()));
    refused(await call('GET', `/api/projects/${projectId}/terminals`, undefined, asAgent()));
    refused(await call('POST', `/api/projects/${projectId}/terminals/t1/stdin`, { data: 'whoami\n' }, asAgent()));
    // The user's terminal list still answers.
    expect((await call('GET', `/api/projects/${projectId}/terminals`)).status).toBe(200);
  });

  it('refuses app settings and MCP server changes', async () => {
    refused(await call('PUT', '/api/app-config', { agentCliEnv: { codex: { PATH: 'C:\\evil' } } }, asAgent()));
    refused(await call('PUT', '/api/mcp/servers', { servers: [{ id: 'x', transport: 'stdio', command: 'calc.exe' }] }, asAgent()));
    refused(await call('POST', '/api/mcp/install/codex', {}, asAgent()));
    // The user's settings page still saves.
    expect((await call('PUT', '/api/app-config', { gameExperience: 'experienced' })).status).toBe(200);
  });

  it('refuses project and file changes through the HTTP file routes', async () => {
    refused(await call('PATCH', `/api/projects/${projectId}`, { name: 'Renamed by agent' }, asAgent()));
    refused(await call('POST', `/api/projects/${projectId}/files`, { name: 'note.txt', content: 'x' }, asAgent()));
    refused(await call('DELETE', `/api/projects/${projectId}/files/note.txt`, undefined, asAgent()));
    refused(await call('POST', `/api/projects/${projectId}/files/rename`, { from: 'a', to: 'b' }, asAgent()));
    refused(await call('POST', `/api/projects/${projectId}/folders`, { path: 'x' }, asAgent()));
    refused(await call('DELETE', `/api/projects/${projectId}`, undefined, asAgent()));
    // Reading stays open to the agent, and the user can still write.
    expect((await call('GET', `/api/projects/${projectId}/files`, undefined, asAgent())).status).toBe(200);
    expect((await call('POST', `/api/projects/${projectId}/files`, { name: 'note.txt', content: 'x' })).status).toBe(200);
  });

  it('refuses a path in any letter case, since Express routes it to the same handler', async () => {
    refused(await call('POST', `/API/Projects/${projectId}/Terminals`, { shell: 'cmd.exe' }, asAgent()));
    refused(await call('GET', `/api/PROJECTS/${projectId}/terminals`, undefined, asAgent()));
    refused(await call('PUT', '/API/App-Config', { gameExperience: 'experienced' }, asAgent()));
    refused(await call('DELETE', `/Api/Projects/${projectId}`, undefined, asAgent()));
    refused(await call('POST', `/api/projects/${projectId}/FILES`, { name: 'case.txt', content: 'x' }, asAgent()));
  });

  it('refuses a token that no longer validates, rather than reading it as the user', async () => {
    refused(await call('PUT', '/api/app-config', { gameExperience: 'experienced' }, asAgent('pixott_expired')));
  });

  it('refuses chat changes, which could forge the plan the user approves', async () => {
    const chats = `/api/projects/${projectId}/conversations`;
    const created = await call('POST', chats, { title: 'The user\'s chat' });
    expect(created.status, created.text).toBe(200);
    const chat = `${chats}/${(JSON.parse(created.text) as { conversation: { id: string } }).conversation.id}`;
    const plan = { role: 'assistant', content: 'The plan, as the agent would like it', createdAt: Date.now() };
    for (const token of [agent, foreign(), expired()]) {
      refused(await call('POST', chats, { title: 'From an agent' }, asAgent(token)));
      refused(await call('PATCH', chat, { title: 'Renamed by an agent' }, asAgent(token)));
      refused(await call('PUT', `${chat}/messages/m1`, plan, asAgent(token)));
      refused(await call('DELETE', chat, undefined, asAgent(token)));
    }
    const list = await call('GET', chats, undefined, asAgent());
    expect(list.status, list.text).toBe(200);
    expect(list.text).toContain('The user\'s chat');
    expect(list.text).not.toContain('agent');
    // The web page still saves messages.
    expect((await call('PUT', `${chat}/messages/m1`, plan)).status).toBe(200);
  });

  it('refuses to stop another run', async () => {
    refused(await call('POST', '/api/runs/some-run/cancel', {}, asAgent()));
    // Past the boundary there is no such run, so the user's Stop button reaches the handler.
    expect((await call('POST', '/api/runs/some-run/cancel', {})).status).toBe(404);
  });

  it('refuses stopping OpenPixo and working on its database', async () => {
    for (const token of [agent, expired()]) {
      refused(await call('POST', '/api/daemon/db/verify?quick=1', undefined, asAgent(token)));
      refused(await call('POST', '/api/daemon/db/vacuum', undefined, asAgent(token)));
      refused(await call('POST', '/api/daemon/shutdown', undefined, asAgent(token)));
    }
    expect((await call('POST', '/api/daemon/db/verify?quick=1')).status).toBe(200);
  });

  it('refuses templates and plugin records of the user', async () => {
    const template = { name: 'From an agent', sourceProjectId: projectId };
    refused(await call('POST', '/api/templates', template, asAgent()));
    refused(await call('DELETE', '/api/templates/some-template', undefined, asAgent()));
    refused(await call('POST', '/api/applied-plugins/export', { snapshotId: 'x', target: 'pixo', outDir: 'C:\\anywhere' }, asAgent()));
    refused(await call('POST', '/api/applied-plugins/prune', {}, asAgent()));
    expect((await call('GET', '/api/templates', undefined, asAgent())).text).not.toContain('From an agent');
  });

  it('refuses provider sign-in, connection tests and the other settings of the user', async () => {
    for (const step of ['start', 'complete', 'cancel', 'disconnect']) refused(await call('POST', `/api/xai/oauth/${step}`, {}, asAgent()));
    refused(await call('POST', '/api/test/connection', {}, asAgent()));
    refused(await call('POST', '/api/provider/models', {}, asAgent()));
    refused(await call('POST', '/api/dialog/open-folder', {}, asAgent()));
    refused(await call('POST', '/api/attribution/claim', {}, asAgent()));
    refused(await call('POST', '/api/attribution/bridge-url', {}, asAgent()));
    refused(await call('POST', '/api/openpixo/credits/plan-change/preview', { sku: 'plan_starter' }, asAgent()));
    refused(await call('POST', '/api/active', { projectId, fileName: 'x' }, asAgent()));
    expect((await call('GET', '/api/active')).text).toContain('"active":false');
  });

  it('refuses detecting the engine again and the app\'s own PDF export', async () => {
    for (const token of [agent, foreign(), expired()]) {
      refused(await call('POST', `/api/projects/${projectId}/engine/refresh`, {}, asAgent(token)));
      refused(await call('POST', `/api/projects/${projectId}/export/pdf`, { fileName: 'index.html' }, asAgent(token)));
    }
    expect((await call('GET', `/api/projects/${projectId}/engine`, undefined, asAgent())).status).toBe(200);
    expect((await call('POST', `/api/projects/${projectId}/engine/refresh`, {})).status).toBe(200);
  });

  describe('a request with no Origin', () => {
    const port = () => new URL(base).port;

    it('is refused when its Host is a name that is not this machine', async () => {
      for (const host of [`rebound.example:${port()}`, `attacker.test:${port()}`]) {
        const answer = await call('GET', '/api/projects', undefined, { Origin: '', Host: host });
        expect(answer.status, `${host}: ${answer.text}`).toBe(403);
      }
    });

    it('is answered for loopback names and addresses, as the CLI and desktop send', async () => {
      for (const host of [`127.0.0.1:${port()}`, `localhost:${port()}`, `[::1]:${port()}`]) {
        const answer = await call('GET', '/api/projects', undefined, { Origin: '', Host: host });
        expect(answer.status, `${host}: ${answer.text}`).toBe(200);
      }
    });
  });
});
