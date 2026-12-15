import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { handlePlanRequest } from '../../src/runtimes/plan-mcp-server.js';

let root: string;
let project: string;
const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
const call = (args: Record<string, unknown>) => handlePlanRequest({
  method: 'tools/call', id: 1, params: { name: 'plan', arguments: args },
}, { token: 'test-grant', project, projectId: 'current', base: 'http://127.0.0.1:1111', request });

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'plan-mcp-'));
  project = path.join(root, 'project');
  await mkdir(project);
  await writeFile(path.join(project, 'README.md'), 'project notes');
  await writeFile(path.join(project, '.env'), 'private marker');
  await writeFile(path.join(root, 'outside'), 'outside marker');

  request.mockClear();
});

afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('structured planning operations', () => {
  it('rejects a hard-linked file even when its name is public', async () => {
    await link(path.join(root, 'outside'), path.join(project, 'visible.txt'));
    expect(await call({ action: 'read', path: 'visible.txt' })).toHaveProperty('error');
    expect(request).not.toHaveBeenCalled();
  });

  it('refuses directory junctions for reads and concept output', async () => {
    await symlink(root, path.join(project, 'concept'), 'junction');
    expect(await call({ action: 'read', path: 'concept/outside' })).toHaveProperty('error');
    expect(await call({ action: 'concept', model: 'image', prompt: 'fox', path: 'concept/fox.png' })).toHaveProperty('error');
    expect(request).not.toHaveBeenCalled();
    expect(JSON.stringify(await call({ action: 'list' }))).not.toContain('concept');
  });

  it('reads project text and lists only visible entries', async () => {
    const files = JSON.stringify(await call({ action: 'list' }));
    expect(files).toContain('README.md');
    expect(files).not.toMatch(/\.env|linked/);
    expect(JSON.stringify(await call({ action: 'read', path: 'README.md' }))).toContain('project notes');
    for (const file of ['../outside', '.env', 'C:/other', 'README.md:stream']) {
      const denied = await call({ action: 'read', path: file });
      expect(denied).toHaveProperty('error');
      expect(JSON.stringify(denied)).not.toContain('marker');
    }
    expect(request).not.toHaveBeenCalled();
  });

  it('disables the installed style explicitly for a planning sample', async () => {
    const result = await call({ action: 'concept', path: 'concept/style-1.png', prompt: 'forest', model: 'image', aspect: '16:9', styleId: 'none' });
    expect(result).toHaveProperty('result');
    expect(JSON.parse(request.mock.calls[0]![1].body as string)).toMatchObject({ styleId: null, aspect: '16:9' });
  });

  it('sends literal prompts and fixed project requests to the daemon, without a shell', async () => {
    const prompt = 'An artist\'s “fox” ; | $symbol (literal)\n16-bit';
    expect(await call({ action: 'concept', model: 'image', prompt, path: 'concept/fox.png' })).toHaveProperty('result');
    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:1111/api/tools/media/generate');
    expect(JSON.parse(init.body as string)).toEqual({ surface: 'image', model: 'image', prompt, output: 'concept/fox.png' });
    expect(init.headers).toHaveProperty('authorization', 'Bearer test-grant');
    expect(init.redirect).toBe('error');
    await call({ action: 'styleSet', id: 'retro' });
    expect(request.mock.calls[1]![0]).toContain('/projects/current/art-style');
    await call({ action: 'wait', id: 'task-1' });
    expect(request.mock.calls[2]![0]).toContain('/tasks/task-1/wait');
  });

  it('rejects unrecognized calls, additional capabilities and paths outside the concept directory', async () => {
    const concept = { action: 'concept', model: 'image', prompt: 'fox', path: 'concept/fox.png' };
    for (const args of [
      { action: 'shell', command: 'pixo style list' }, { action: 'styleReference', path: '.hidden/image.png' },
      { action: 'styleSet', id: 'retro', projectId: 'another' }, { ...concept, surface: 'video' },
      { ...concept, path: 'index.html' }, { ...concept, path: 'concept/../over.png' },
      { ...concept, path: 'concept/file.ts' }, { ...concept, path: 'linked/fox.png' },
      { ...concept, quoteId: 'no' }, { ...concept, daemonUrl: 'no' },
    ]) expect(await call(args)).toHaveProperty('error');
    expect(request).not.toHaveBeenCalled();
    expect(await readdir(project)).toHaveLength(2);
    expect(await readFile(path.join(project, 'README.md'), 'utf8')).toBe('project notes');
  });
});
