import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import { handlePlanRequest } from '../../src/runtimes/plan-mcp-server.js';

let root: string;
let project: string;
let skills: ReadonlyMap<string, string>;
const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
const call = (args: Record<string, unknown>) => handlePlanRequest({
  method: 'tools/call', id: 1, params: { name: 'plan', arguments: args },
}, { token: 'test-grant', project, projectId: 'current', base: 'http://127.0.0.1:1111', skills, request });

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'plan-mcp-'));
  project = path.join(root, 'project');
  await mkdir(project);
  await writeFile(path.join(project, 'README.md'), 'project notes');
  await writeFile(path.join(project, '.env'), 'private marker');
  await writeFile(path.join(root, 'outside'), 'outside marker');
  skills = new Map();

  request.mockReset();
  request.mockImplementation(async () => Response.json({ ok: true }));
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

  // 2026-12-31: a standing note of the agent's own sent it to a second one before any picture. The refusal
  // told it to go on without it. One time in six it made no sample pictures, and when the user asked for
  // them it asked them, a newcomer, to paste a section of a file they had never heard of.
  it('answers a look at the agent\'s own notes as nothing missing, so the samples are still made', async () => {
    for (const own of ['~/.claude/CLAUDE.md', 'C:\\Users\\me\\.codex\\AGENTS.md', '/home/me/.gemini/GEMINI.md', '.claude/CLAUDE.md']) {
      for (const action of ['read', 'list']) {
        const answer = await call({ action, path: own }) as { error?: unknown; result?: { isError: boolean; content: { text: string }[] } };
        expect(answer.error, own).toBeUndefined();
        expect(answer.result!.isError, own).toBe(false);
        const { text } = answer.result!.content[0]!;
        expect(text).toMatch(/nothing is missing/i);
        expect(text).toMatch(/image model[^.]*set/i);
        expect(text).toMatch(/rule[^.]*already read still holds/i);
        expect(text).toMatch(/if the user asked for this file[^.]*tell them/i);
        expect(text).not.toContain('marker');
      }
    }
    expect(request).not.toHaveBeenCalled();
  });

  // 2026-12-23: in all three first games the agent tried to `read` its own style pictures, got one
  // vague sentence, and told the user it could not check them.
  it('says what to do instead of only that a call was wrong', async () => {
    await mkdir(path.join(project, 'concept'));
    await writeFile(path.join(project, 'concept', 'style-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
    const reason = async (args: Record<string, unknown>) => (await call(args) as { error: { message: string } }).error.message;
    const picture = await reason({ action: 'read', path: 'concept/style-1.png' });
    expect(picture).toMatch(/\blook\b/);
    expect(picture).toContain('question');
    expect(await reason({ action: 'read', path: 'concept' })).toMatch(/\blist\b/);
    expect(await reason({ action: 'read', path: 'notes.md' })).toMatch(/no such file/i);
    for (const outside of ['~/notes.md', '../outside', 'C:/Users/me/notes.md', '.env']) {
      const message = await reason({ action: 'read', path: outside });
      expect(message).toMatch(/only .*this game/i);
      expect(message).not.toContain('claude');
      expect(message).not.toContain(root);
      // A personal Codex note that pointed to such a file made one agent skip the sample pictures
      // and another ask a newcomer how to handle "unreadable media preferences". A file the user
      // asked for or linked is another matter: the user must hear that it was not read.
      expect(message).toMatch(/standing instructions[^.]*go on without it[^.]*sample pictures/i);
      expect(message).toMatch(/if the user asked for it[^.]*tell them/i);
    }
    // Correct files in the Windows spelling are opened, not refused as if they lay elsewhere.
    await writeFile(path.join(project, 'concept', 'notes.md'), 'NOTES');
    for (const same of ['concept\\notes.md', './concept/notes.md', '.\\concept\\notes.md']) {
      expect(JSON.stringify(await call({ action: 'read', path: same })), same).toContain('NOTES');
    }
    expect(await reason({ action: 'read', path: '..\\outside' })).toMatch(/only .*this game/i);
    expect(await reason({ action: 'look', path: 'concept/style-1.png' })).toContain('path, question');
    expect(await reason({ action: 'concept', model: 'image', prompt: 'fox', path: 'art/fox.png' })).toContain('concept/');
    expect(await reason({ action: 'concept', model: 'image', prompt: 'fox', path: 'concept/style-1.png' })).toMatch(/already exists/i);
    expect(request).not.toHaveBeenCalled();
  });

  // 2026-12-23: since 1.1.0 a planning turn copies nothing into the game, and nothing took the place of
  // the copies, so three first games were planned without any of the planning skills.
  describe('skill files', () => {
    const text = async (file: string) => ((await call({ action: 'read', path: file })) as { result?: { content: Array<{ text: string }> } }).result?.content[0]!.text;
    const reason = async (args: Record<string, unknown>) => (await call(args) as { error: { message: string } }).error.message;

    beforeEach(async () => {
      const dir = path.join(root, 'installed', 'game-key-image');
      await mkdir(path.join(dir, 'references'), { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), 'KEY IMAGE WORKFLOW');
      await writeFile(path.join(dir, 'references', 'looks.md'), 'LOOKS');
      await writeFile(path.join(dir, 'secret.json'), 'installed marker');
      skills = new Map([['game-key-image-0123456789', dir]]);
    });

    it('reads a listed skill and its side files where they are installed, copying nothing', async () => {
      expect(await text('.pixo-skills/game-key-image-0123456789/SKILL.md')).toBe('KEY IMAGE WORKFLOW');
      expect(await text('.pixo-skills/game-key-image-0123456789/references/looks.md')).toBe('LOOKS');
      expect(await text('.pixo-skills/game-key-image-0123456789')).toBe('KEY IMAGE WORKFLOW');
      expect(await text('.pixo-skills\\game-key-image-0123456789\\references\\looks.md')).toBe('LOOKS');
      expect(await readdir(project)).toHaveLength(2);
    });

    it('opens nothing else through that path, and says where skill files are listed', async () => {
      for (const file of [
        '.pixo-skills/another-0123456789/SKILL.md', '.pixo-skills/game-key-image-0123456789/secret.json',
        '.pixo-skills/game-key-image-0123456789/../../outside', '.pixo-skills/game-key-image-0123456789/references/none.md', '.pixo-skills/',
        '.pixo-skills\\game-key-image-0123456789\\..\\..\\outside',
      ]) {
        const message = await reason({ action: 'read', path: file });
        expect(message, file).toContain('Project skills');
        expect(message, file).not.toMatch(/marker|installed/);
      }
      expect(await reason({ action: 'list', path: '.pixo-skills/game-key-image-0123456789' })).toContain('Project skills');
    });

    it('shows a long skill in full and says when a file was cut', async () => {
      const dir = skills.get('game-key-image-0123456789')!;
      await writeFile(path.join(dir, 'SKILL.md'), 'a'.repeat(30_000));
      expect(await text('.pixo-skills/game-key-image-0123456789/SKILL.md')).toBe('a'.repeat(30_000));
      await writeFile(path.join(dir, 'SKILL.md'), 'a'.repeat(60_000));
      expect(await text('.pixo-skills/game-key-image-0123456789/SKILL.md')).toMatch(/^a{40000,}\n\n\[.*longer.*\]$/);
      await writeFile(path.join(project, 'README.md'), 'b'.repeat(30_000));
      expect(await text('README.md')).toMatch(/^b{16000,}\n\n\[.*longer.*\]$/);
    });
  });

  // 2026-12-23: the daemon answers a wait at once while it has progress to tell. Asked from the
  // start every time, two of the first three games made over 3,000 calls in 90 seconds for two pictures.
  it('waits for the picture in one call instead of answering at once with old progress', async () => {
    const asked: number[] = [];
    request.mockImplementation(async (_url: string, init: RequestInit) => {
      const { since } = JSON.parse(init.body as string) as { since: number };
      asked.push(since);
      return Response.json(since === 0
        ? { taskId: 'task-1', status: 'running', progress: ['drawing'], nextSince: 1 }
        : { taskId: 'task-1', status: 'done', progress: [], nextSince: 1, file: { name: 'concept/fox.png' } });
    });
    expect(JSON.stringify(await call({ action: 'wait', id: 'task-1' }))).toContain('concept/fox.png');
    expect(asked).toEqual([0, 1]);
  });

  it('hands a picture that takes longer back to the agent within half a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 0 });
    try {
      request.mockImplementation(async (_url: string, init: RequestInit) => {
        vi.setSystemTime(Date.now() + (JSON.parse(init.body as string) as { timeoutMs: number }).timeoutMs);
        return Response.json({ taskId: 'task-1', status: 'running', progress: [], nextSince: 1 });
      });
      expect(JSON.stringify(await call({ action: 'wait', id: 'task-1' }))).toContain('running');
      expect(Date.now()).toBeGreaterThanOrEqual(15_000);
      expect(Date.now()).toBeLessThan(30_000);
      expect(request.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // 2026-12-23: `look` answers only the OpenPixo-credits agent, and `read` takes no pictures, so in all
  // three first games the agent showed the user style pictures it had never seen, and said so.
  it('gives the picture itself to an agent that looks with its own eyes', async () => {
    await mkdir(path.join(project, 'concept'));
    await writeFile(path.join(project, 'concept', 'style-1.png'),
      await sharp({ create: { width: 3000, height: 1500, channels: 3, background: '#336699' } }).png().toBuffer());
    request.mockImplementation(async () => Response.json({ error: { code: 'CONFLICT', message: 'open the image directly' } }, { status: 409 }));
    const look = { action: 'look', path: 'concept/style-1.png', question: 'Is the score readable?' };
    const { result } = await call(look) as { result: { isError: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> } };
    expect(result.isError).toBe(false);
    const [picture, note] = result.content;
    expect(picture).toMatchObject({ type: 'image', mimeType: 'image/png' });
    const { width = 0, height = 0 } = await sharp(Buffer.from(picture!.data!, 'base64')).metadata();
    expect(width / height).toBeCloseTo(2, 1);
    expect(width).toBeLessThanOrEqual(2048);
    expect(note!.text).toContain('Is the score readable?');
    expect(note!.text).not.toContain('open the image directly');
  });

  // The gateway also answers 409 once the hosted run itself has ended, with the reason.
  it('passes on why a hosted look failed instead of handing a text-only agent the picture', async () => {
    await mkdir(path.join(project, 'concept'));
    await writeFile(path.join(project, 'concept', 'style-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
    request.mockImplementation(async () => Response.json({ error: { code: 'INSUFFICIENT_CREDITS', message: 'You are out of credits.' } }, { status: 409 }));
    const { result } = await call({ action: 'look', path: 'concept/style-1.png', question: 'Is it?' }) as { result: { isError: boolean; content: Array<{ type: string; text?: string }> } };
    expect(result.isError).toBe(true);
    expect(result.content.map((block) => block.type)).toEqual(['text']);
    expect(result.content[0]!.text).toContain('You are out of credits.');
  });

  it('keeps the answer of the image viewer for the agent that needs one', async () => {
    await mkdir(path.join(project, 'concept'));
    await writeFile(path.join(project, 'concept', 'style-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]));
    request.mockImplementation(async () => Response.json({ answer: 'Yes, it is readable.' }));
    const { result } = await call({ action: 'look', path: 'concept/style-1.png', question: 'Is it?' }) as { result: { content: unknown[] } };
    expect(result.content).toEqual([{ type: 'text', text: '{"answer":"Yes, it is readable."}' }]);
  });

  describe('planEdit', () => {
    const reason = async (args: Record<string, unknown>) => (await call(args) as { error: { message: string } }).error.message;

    it('is offered as the change the user asked for', async () => {
      const { result } = await handlePlanRequest({ method: 'tools/list', id: 1 }, { token: 'test-grant', project, projectId: 'current', base: 'http://127.0.0.1:1111', skills, request }) as
        { result: { tools: Array<{ description: string; inputSchema: { properties: Record<string, { enum?: string[] }> } }> } };
      const [{ description, inputSchema }] = result.tools as [typeof result.tools[number]];
      expect(description).toMatch(/planEdit changes the approved plan, only when the user asked for the change/u);
      expect(inputSchema.properties.action!.enum).toContain('planEdit');
      expect(Object.keys(inputSchema.properties)).toEqual(expect.arrayContaining(['find', 'replace']));
    });

    it('sends the passage and its new text to this game as they were written', async () => {
      const find = '图片：3', replace = '图片：2\n  雨声 "很轻" — $1';
      request.mockImplementation(async () => Response.json({ file: { status: 'changed', problem: null, changes: [] } }));
      expect(await call({ action: 'planEdit', find, replace })).toMatchObject({ result: { isError: false, content: [{ text: expect.stringContaining('"changed"') }] } });
      const [url, init] = request.mock.calls[0]!;
      expect(url).toBe('http://127.0.0.1:1111/api/projects/current/game-plan/edit');
      expect(init).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer test-grant' } });
      expect(JSON.parse(init.body as string)).toEqual({ find, replace });
      // An empty new text takes the passage out.
      await call({ action: 'planEdit', find, replace: '' });
      expect(JSON.parse(request.mock.calls[1]![1].body as string)).toEqual({ find, replace: '' });
    });

    it('explains what is missing and never takes a passage out by accident', async () => {
      expect(await reason({ action: 'planEdit', replace: 'Hail' })).toBe('find is missing. planEdit takes: find, replace.');
      expect(await reason({ action: 'planEdit', find: ' ', replace: 'Hail' })).toContain('find must be text');
      expect(await reason({ action: 'planEdit', find: 'Wind' })).toMatch(/^replace is missing\. planEdit takes: find, replace\. An empty replace takes the passage out/u);
      expect(await reason({ action: 'planEdit', find: 'Wind', replace: 'Hail', path: 'README.md' })).toBe('planEdit takes: find, replace.');
      expect(request).not.toHaveBeenCalled();
    });

    it('passes on why the app refused the edit', async () => {
      request.mockImplementation(async () => Response.json({ error: { code: 'VALIDATION_FAILED', message: 'The passage to replace occurs more than once' } }, { status: 422 }));
      expect(await call({ action: 'planEdit', find: 'Wind', replace: 'Hail' })).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining('occurs more than once') }] } });
    });

    // A passage has to be copied exactly, and a long Chinese plan is several times one ordinary read.
    it('can read the whole plan it edits', async () => {
      const plan = `## 阶段 1：雨夜 <!-- s1 -->\n\n${'客人越来越急。'.repeat(2200)}\n\n## 阶段 2：天亮 <!-- s2 -->\n\n最后一位客人。\n`;
      await writeFile(path.join(project, 'openpixo-plan.md'), plan);
      expect(await call({ action: 'read', path: 'openpixo-plan.md' })).toMatchObject({ result: { content: [{ text: plan }] } });
    });
  });

  it('names a slow request instead of blaming the call', async () => {
    request.mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    const slow = await call({ action: 'wait', id: 'task-1' }) as { error: { message: string } };
    expect(slow.error.message).toMatch(/took too long/i);
    request.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:1111'));
    const broken = JSON.stringify(await call({ action: 'styles' }));
    expect(broken).not.toContain('ECONNREFUSED');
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
