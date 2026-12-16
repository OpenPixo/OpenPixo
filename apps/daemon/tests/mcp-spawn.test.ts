// Capture exactly the per-run --mcp-config file read by the fake CLI before the daemon cleans up.

import type http from 'node:http';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { existsSync, promises as fsp, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { insertConversation } from '../src/db.js';
import { startServer } from '../src/server.js';

import { parseRunToolBundleForRequest, validateRunToolBundleForAgent } from '../src/run-tool-bundle.js';

interface CapturedConfig {
  file: string | null;
  mcpServers: Record<string, unknown>;
}

async function withFakeClaude<T>(run: (capture: () => Promise<CapturedConfig>) => Promise<T>): Promise<T> {
  const dir = await fsp.mkdtemp(join(tmpdir(), 'pixo-mcp-spawn-bin-'));
  const oldPath = process.env.PATH;
  const oldClaudeBin = process.env.CLAUDE_BIN;
  const oldAgentHome = process.env.PIXO_AGENT_HOME;
  // Fake `claude` that prints stream-json the daemon understands and exits 0.
  // The single result frame is enough to drive the run to `succeeded`.
  const captureFile = join(dir, 'captured.json');
  const script = `
if (process.argv.includes('--version')) { console.log('claude-code 1.0.0'); process.exit(0); }
if (process.argv.includes('--help')) { console.log('Usage: claude -p --mcp-config <file>'); process.exit(0); }
if (!process.argv.includes('--output-format')) process.exit(0);
const fs = require('node:fs');
const i = process.argv.indexOf('--mcp-config');
const file = i < 0 ? null : process.argv[i + 1];
const config = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : { mcpServers: {} };
fs.writeFileSync(${JSON.stringify(captureFile)}, JSON.stringify({ file, ...config }));
const out = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 1,
  total_cost_usd: 0,
  usage: { input_tokens: 1, output_tokens: 1 },
  result: 'ok',
};
console.log(JSON.stringify(out));
process.exit(0);
`;
  try {
    if (process.platform === 'win32') {
      const runner = join(dir, 'claude-test-runner.cjs');
      await fsp.writeFile(runner, script);
      await fsp.writeFile(
        join(dir, 'claude.cmd'),
        `@echo off\r\nnode "${runner}" %*\r\n`,
      );
    } else {
      const bin = join(dir, 'claude');
      await fsp.writeFile(bin, `#!/usr/bin/env node\n${script}`);
      await fsp.chmod(bin, 0o755);
    }
    process.env.PATH = `${dir}${delimiter}${oldPath ?? ''}`;
    delete process.env.CLAUDE_BIN;
    process.env.PIXO_AGENT_HOME = dir;
    return await run(async () => {
      const captured = JSON.parse(await fsp.readFile(captureFile, 'utf8')) as CapturedConfig;
      if (captured.file) {
        expect(captured.file).toMatch(/[\\/]runs[\\/][^\\/]+[\\/]extensions[\\/][^\\/]+[\\/]mcp\.json$/u);
        await expect.poll(() => existsSync(captured.file!)).toBe(false);
      }
      return captured;
    });
  } finally {
    process.env.PATH = oldPath;
    if (oldClaudeBin === undefined) delete process.env.CLAUDE_BIN;
    else process.env.CLAUDE_BIN = oldClaudeBin;
    if (oldAgentHome === undefined) delete process.env.PIXO_AGENT_HOME;
    else process.env.PIXO_AGENT_HOME = oldAgentHome;
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function waitForRunStatus(
  baseUrl: string,
  runId: string,
): Promise<{ status: string; error?: string | null; errorCode?: string | null }> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const r = await fetch(`${baseUrl}/api/runs/${runId}`);
    const body = (await r.json()) as {
      status: string;
      error?: string | null;
      errorCode?: string | null;
    };
    if (body.status !== 'queued' && body.status !== 'running') return body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('run did not finish within 5s of polling');
}

describe('isolated MCP config for Claude Code', () => {
  let server: http.Server;
  let baseUrl: string;
  const projectsToClean: string[] = [];
  const tempDirs: string[] = [];

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
  });

  afterAll(async () => {
    for (const id of projectsToClean.splice(0)) {
      await fetch(`${baseUrl}/api/projects/${id}`, { method: 'DELETE' }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterEach(async () => {
    // Always reset the global MCP servers list so test ordering doesn't matter.
    await fetch(`${baseUrl}/api/mcp/servers`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ servers: [] }),
    }).catch(() => {});
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createProject(): Promise<{ id: string; dir: string; conversationId: string }> {
    const id = `mcp-spawn-${randomUUID()}`;
    const r = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, name: id, skipDiscoveryBrief: true }),
    });
    expect(r.ok).toBe(true);
    const body = (await r.json()) as { conversationId: string };
    projectsToClean.push(id);
    // The daemon owns its data dir; we discover the on-disk project path by
    // having the daemon return the upload root, then composing path manually.
    // Use the same path the daemon's `ensureProject` uses.
    const projectsBase = process.env.PIXO_DATA_DIR
      ? join(process.env.PIXO_DATA_DIR, 'projects')
      : join(process.cwd(), '.pixo', 'projects');
    return { id, dir: join(projectsBase, id), conversationId: body.conversationId };
  }

  async function importFolderProject(): Promise<{
    id: string;
    dir: string;
    externalDir: string;
    conversationId: string;
  }> {
    const externalDir = await fsp.mkdtemp(join(tmpdir(), 'pixo-mcp-import-'));
    tempDirs.push(externalDir);
    await fsp.writeFile(join(externalDir, 'index.html'), '<!doctype html>');
    const r = await fetch(`${baseUrl}/api/import/folder`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseDir: externalDir }),
    });
    expect(r.ok).toBe(true);
    const body = (await r.json()) as { project: { id: string }; conversationId: string };
    projectsToClean.push(body.project.id);
    const projectsBase = process.env.PIXO_DATA_DIR
      ? join(process.env.PIXO_DATA_DIR, 'projects')
      : join(process.cwd(), '.pixo', 'projects');
    return {
      id: body.project.id,
      dir: join(projectsBase, body.project.id),
      externalDir,
      conversationId: body.conversationId,
    };
  }

  async function withSandboxMode<T>(run: () => Promise<T>): Promise<T> {
    const previous = process.env.PIXO_SANDBOX_MODE;
    process.env.PIXO_SANDBOX_MODE = '1';
    try {
      return await run();
    } finally {
      if (previous == null) delete process.env.PIXO_SANDBOX_MODE;
      else process.env.PIXO_SANDBOX_MODE = previous;
    }
  }

  it('delivers enabled servers to Claude and drops them on the next run after clearing', async () => {
    await withFakeClaude(async (capture) => {
      // Configure one enabled SSE server. URL gets normalized (trailing slash).
      const putRes = await fetch(`${baseUrl}/api/mcp/servers`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          servers: [
            {
              id: 'higgsfield',
              transport: 'sse',
              enabled: true,
              url: 'https://mcp.higgsfield.ai',
            },
          ],
        }),
      });
      expect(putRes.ok).toBe(true);

      const { id, dir } = await createProject();

      const chatRes = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId: 'claude',
          projectId: id,
          message: 'hello mcp',
        }),
      });
      expect(chatRes.status).toBe(202);
      const { runId } = (await chatRes.json()) as { runId: string };
      expect((await waitForRunStatus(baseUrl, runId)).status).toBe('succeeded');

      const target = join(dir, '.mcp.json');
      expect(existsSync(target)).toBe(false);
      const written = await capture();
      expect(written.file).toBeTruthy();
      expect(written.mcpServers).toBeDefined();
      expect(written.mcpServers.higgsfield).toMatchObject({
        type: 'sse',
        url: 'https://mcp.higgsfield.ai/',
      });

      // The following invocation must not inherit servers from this run.
      await fetch(`${baseUrl}/api/mcp/servers`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ servers: [] }),
      });

      const chat2 = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId: 'claude',
          projectId: id,
          message: 'second turn',
        }),
      });
      expect(chat2.status).toBe(202);
      const { runId: runId2 } = (await chat2.json()) as { runId: string };
      expect((await waitForRunStatus(baseUrl, runId2)).status).toBe('succeeded');
      expect(await capture()).toEqual({ file: null, mcpServers: {} });

      expect(existsSync(target)).toBe(false);
    });
  }, 30_000);

  it('connects Unity\'s own MCP server to runs in a Unity project with the Pipeline package', async () => {
    await withFakeClaude(async (capture) => {
      // A Unity project in a subfolder, as `unity projects create Game --path .` makes it.
      const externalDir = await fsp.mkdtemp(join(tmpdir(), 'pixo-mcp-unity-'));
      await fsp.mkdir(join(externalDir, 'Game', 'ProjectSettings'), { recursive: true });
      await fsp.mkdir(join(externalDir, 'Game', 'Assets'), { recursive: true });
      await fsp.mkdir(join(externalDir, 'Game', 'Packages'), { recursive: true });
      await fsp.writeFile(join(externalDir, 'Game', 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.6.6f1\n');
      await fsp.writeFile(join(externalDir, 'Game', 'Packages', 'manifest.json'), JSON.stringify({ dependencies: { 'com.unity.pipeline': '0.9.1-exp.1' } }));
      // A stand-in Unity CLI first on PATH; the fake Claude never starts MCP servers, so it never runs.
      const cliDir = await fsp.mkdtemp(join(tmpdir(), 'pixo-mcp-unity-cli-'));
      tempDirs.push(cliDir);
      const cli = join(cliDir, process.platform === 'win32' ? 'unity.cmd' : 'unity');
      await fsp.writeFile(cli, process.platform === 'win32' ? '@echo off\r\nexit /b 1\r\n' : '#!/bin/sh\nexit 1\n');
      if (process.platform !== 'win32') await fsp.chmod(cli, 0o755);
      const pathBefore = process.env.PATH;
      process.env.PATH = `${cliDir}${delimiter}${pathBefore ?? ''}`;
      let projectId: string | null = null;
      try {
        const imported = await fetch(`${baseUrl}/api/import/folder`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ baseDir: externalDir }),
        });
        expect(imported.ok).toBe(true);
        const { project } = (await imported.json()) as { project: { id: string } };
        projectId = project.id;

        const chatRes = await fetch(`${baseUrl}/api/runs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ agentId: 'claude', projectId: project.id, message: 'check the scene' }),
        });
        expect(chatRes.status).toBe(202);
        const { runId } = (await chatRes.json()) as { runId: string };
        expect((await waitForRunStatus(baseUrl, runId)).status).toBe('succeeded');

        const written = await capture();
        // PATH lookup spells the extension as PATHEXT does (`unity.CMD`).
        expect(String((written.mcpServers.unity as { command?: string } | undefined)?.command).toLowerCase()).toBe(cli.toLowerCase());
        expect(written.mcpServers.unity).toMatchObject({
          args: ['mcp', '--project-path', expect.stringMatching(/[\\/]Game$/u)],
          env: { UNITY_NO_BANNER: '1', UNITY_NON_INTERACTIVE: '1' },
        });
        // Nothing is written into the user's folder.
        expect(existsSync(join(externalDir, '.mcp.json'))).toBe(false);
      } finally {
        process.env.PATH = pathBefore;
        // Close the project first; Windows can still hold the folder for a moment after the run.
        if (projectId) await fetch(`${baseUrl}/api/projects/${projectId}`, { method: 'DELETE' }).catch(() => {});
        await fsp.rm(externalDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
      }
    });
  }, 30_000);

  it('fails sandbox runs for imported-folder projects before writing MCP config', async () => {
    await withFakeClaude(async () => {
      const putRes = await fetch(`${baseUrl}/api/mcp/servers`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          servers: [
            {
              id: 'sandbox-run',
              transport: 'sse',
              enabled: true,
              url: 'https://mcp.example.test',
            },
          ],
        }),
      });
      expect(putRes.ok).toBe(true);

      const { id, dir, externalDir, conversationId } = await importFolderProject();

      await withSandboxMode(async () => {
        const chatRes = await fetch(`${baseUrl}/api/runs`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            agentId: 'claude',
            projectId: id,
            message: 'hello sandbox mcp',
          }),
        });
        expect(chatRes.status).toBe(400);
        const body = (await chatRes.json()) as { error?: { message?: string } };
        expect(body.error?.message).toMatch(/imported-folder projects.*PIXO_SANDBOX_MODE/i);
      });

      const managedTarget = join(dir, '.mcp.json');
      expect(existsSync(managedTarget)).toBe(false);
      expect(existsSync(join(externalDir, '.mcp.json'))).toBe(false);
      const messagesRes = await fetch(
        `${baseUrl}/api/projects/${id}/conversations/${conversationId}/messages`,
      );
      expect(messagesRes.ok).toBe(true);
      const messagesBody = (await messagesRes.json()) as {
        messages: Array<{ role: string; content: string }>;
      };
      expect(messagesBody.messages.some((msg) => msg.content === 'hello sandbox mcp')).toBe(false);
    });
  }, 30_000);

  it('binds conversation-less runs to the seeded project conversation', async () => {
    await withFakeClaude(async () => {
      const { id, conversationId } = await createProject();
      if (!process.env.PIXO_DATA_DIR) {
        throw new Error('PIXO_DATA_DIR is required for seeded conversation tests');
      }
      const sqlite = new Database(join(process.env.PIXO_DATA_DIR, 'app.sqlite'));
      const recentConversationId = `0-later-${randomUUID()}`;
      try {
        const seeded = sqlite
          .prepare('SELECT created_at AS createdAt FROM conversations WHERE id = ?')
          .get(conversationId) as { createdAt: number } | undefined;
        if (!seeded) throw new Error('seeded project conversation missing');
        insertConversation(sqlite as never, {
          id: recentConversationId,
          projectId: id,
          title: 'Recently active',
          createdAt: seeded.createdAt,
          updatedAt: Date.now() + 60_000,
        });
      } finally {
        sqlite.close();
      }

      const chatRes = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId: 'claude',
          projectId: id,
          message: 'headless fallback prompt',
        }),
      });
      expect(chatRes.status).toBe(202);
      const { runId, conversationId: resolvedConversationId } = (await chatRes.json()) as {
        runId: string;
        conversationId: string;
      };
      expect(resolvedConversationId).toBe(conversationId);
      const status = await waitForRunStatus(baseUrl, runId);
      expect(status.status).toBe('succeeded');

      const defaultMessagesRes = await fetch(
        `${baseUrl}/api/projects/${id}/conversations/${conversationId}/messages`,
      );
      expect(defaultMessagesRes.ok).toBe(true);
      const defaultMessages = (await defaultMessagesRes.json()) as {
        messages: Array<{ role: string; content: string }>;
      };
      expect(defaultMessages.messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'user',
            content: 'headless fallback prompt',
          }),
        ]),
      );

      const recentMessagesRes = await fetch(
        `${baseUrl}/api/projects/${id}/conversations/${recentConversationId}/messages`,
      );
      expect(recentMessagesRes.ok).toBe(true);
      const recentMessages = (await recentMessagesRes.json()) as {
        messages: Array<{ content: string }>;
      };
      expect(recentMessages.messages.some((msg) => msg.content === 'headless fallback prompt')).toBe(false);
    });
  }, 30_000);

  it('injects run-scoped MCP servers without saving them to the persistent registry', async () => {
    await withFakeClaude(async (capture) => {
      const { id, dir } = await createProject();

      const chatRes = await fetch(`${baseUrl}/api/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId: 'claude',
          projectId: id,
          message: 'hello run-scoped mcp',
          toolBundle: {
            mcpServers: [
              {
                id: 'run-local',
                transport: 'stdio',
                command: 'node',
                args: ['run-tool.js'],
                env: { RUN_ONLY: '1' },
              },
              {
                id: 'run-remote',
                transport: 'http',
                enabled: true,
                authMode: 'none',
                url: 'https://example.test/mcp',
                headers: { 'X-Run': 'ok' },
              },
            ],
          },
        }),
      });
      expect(chatRes.status).toBe(202);
      const { runId } = (await chatRes.json()) as { runId: string };
      const status = await waitForRunStatus(baseUrl, runId) as {
        status: string;
        toolBundle?: { mcpServers?: Array<{ id: string }> };
      };
      expect(status.status).toBe('succeeded');
      expect(status.toolBundle?.mcpServers?.map((server) => server.id)).toEqual([
        'run-local',
        'run-remote',
      ]);

      const target = join(dir, '.mcp.json');
      expect(existsSync(target)).toBe(false);
      const written = await capture();
      expect(written.file).toBeTruthy();
      expect(written.mcpServers.run_local).toBeUndefined();
      expect(written.mcpServers['run-local']).toMatchObject({
        command: 'node',
        args: ['run-tool.js'],
        env: { RUN_ONLY: '1' },
      });
      expect(written.mcpServers['run-remote']).toMatchObject({
        type: 'http',
        url: 'https://example.test/mcp',
        headers: { 'X-Run': 'ok' },
      });

      const persistedRes = await fetch(`${baseUrl}/api/mcp/servers`);
      expect(persistedRes.ok).toBe(true);
      const persisted = (await persistedRes.json()) as { servers: unknown[] };
      expect(persisted.servers).toEqual([]);
    });
  }, 30_000);

  it('keeps Claude config out of imported folders on both run routes', async () => {
    await withFakeClaude(async (capture) => {
      const { id, dir, externalDir } = await importFolderProject();
      const target = join(externalDir, '.mcp.json');
      const original = '{"mcpServers":{}}';
      await fsp.writeFile(target, original, { flag: 'wx' });
      for (const route of ['runs', 'chat']) {
        const serverId = `run-local-${route}`;
        const response = await fetch(`${baseUrl}/api/${route}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            agentId: 'claude', projectId: id, message: 'imported run-scoped tools',
            toolBundle: { mcpServers: [{ id: serverId, transport: 'stdio', command: 'node' }] },
          }),
        });
        if (route === 'runs') {
          expect(response.status).toBe(202);
          const { runId } = await response.json() as { runId: string };
          expect((await waitForRunStatus(baseUrl, runId)).status).toBe('succeeded');
        } else {
          expect(response.status).toBe(200);
          expect(response.headers.get('content-type')).toContain('text/event-stream');
          await response.text();
        }
        const written = await capture();
        expect(written.mcpServers).toEqual({ [serverId]: expect.objectContaining({ command: 'node' }) });
        expect(existsSync(join(dir, '.mcp.json'))).toBe(false);
        expect(await fsp.readFile(target, 'utf8')).toBe(original);
      }
    });
  }, 30_000);

  it('still rejects imported-folder bundles for legacy injectors that write in the project', () => {
    const parsed = parseRunToolBundleForRequest({ mcpServers: [{ id: 'local', transport: 'stdio', command: 'node' }] });
    if (!parsed.ok) throw new Error(parsed.message);
    const result = validateRunToolBundleForAgent(parsed.bundle,
      { id: 'claude', name: 'Claude', externalMcpInjection: 'claude-mcp-json' },
      { deliveryTarget: 'external-project' });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('toolBundle requires a daemon-managed project') });
  });

  it('rejects malformed run-scoped MCP bundles before creating runs', async () => {
    const { id } = await createProject();

    const invalidRunsRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agentId: 'claude',
        projectId: id,
        message: 'bad tools',
        toolBundle: {
          mcpServers: [
            {
              id: 'missing-command',
              transport: 'stdio',
            },
          ],
        },
      }),
    });
    expect(invalidRunsRes.status).toBe(400);
    const runsBody = (await invalidRunsRes.json()) as { error?: { message?: string } };
    expect(runsBody.error?.message).toContain('toolBundle.mcpServers[0] is invalid');

    const invalidChatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agentId: 'claude',
        projectId: id,
        message: 'bad tools',
        toolBundle: 'bad',
      }),
    });
    expect(invalidChatRes.status).toBe(400);
    const chatBody = (await invalidChatRes.json()) as { error?: { message?: string } };
    expect(chatBody.error?.message).toContain('toolBundle must be an object');
  });

  it('rejects run-scoped MCP bundles the selected runtime cannot receive', async () => {
    const { id, conversationId } = await createProject();

    const unsupportedRuntimeRes = await fetch(`${baseUrl}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        agentId: 'codex',
        projectId: id,
        message: 'bad tools',
        toolBundle: {
          mcpServers: [
            {
              id: 'run-local',
              transport: 'stdio',
              command: 'node',
            },
          ],
        },
      }),
    });
    expect(unsupportedRuntimeRes.status).toBe(400);
    const unsupportedRuntimeBody = (await unsupportedRuntimeRes.json()) as {
      error?: { message?: string };
    };
    expect(unsupportedRuntimeBody.error?.message).toContain(
      'Codex CLI (codex) does not support run-scoped MCP tool bundles',
    );
    const messagesRes = await fetch(
      `${baseUrl}/api/projects/${id}/conversations/${conversationId}/messages`,
    );
    expect(messagesRes.ok).toBe(true);
    const messagesBody = (await messagesRes.json()) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(messagesBody.messages.some((msg) => msg.content === 'bad tools')).toBe(false);


  });
});
