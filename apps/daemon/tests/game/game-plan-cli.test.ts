import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GamePlanFileState, GamePlanView } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_PLAN_USAGE, runGamePlanCli } from '../../src/game/plan-cli.js';
import { newPlanRecord, planView } from '../../src/game/plan-record.js';
import { LIGHTHOUSE_PLAN } from './plan-game-fixture.js';

const base = 'http://127.0.0.1:48091';
const revision = '0123456789abcdef'.repeat(4);
const proposal = { messageId: 'm1', content: 'Build a lighthouse.\nKeep the shore dark.', revision, visualTarget: 'Dusk' };
const state = { plan: { status: 'planning' }, proposal };

describe('reviewing the exact plan in the CLI', () => {
  let exit: typeof process.exitCode;
  let out: string;
  const request = vi.fn<typeof fetch>();
  const run = (...args: string[]) => runGamePlanCli(['plan', ...args, '--project', 'p1', '--daemon-url', base]);

  beforeEach(() => {
    exit = process.exitCode;
    out = '';
    vi.stubEnv('PIXO_TOOL_TOKEN', undefined);
    vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { out += String(chunk); return true; });
    vi.stubGlobal('fetch', request.mockReset());
  });
  afterEach(() => {
    process.exitCode = exit;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('shows what will be approved, the visual target and the exact revision', async () => {
    request.mockResolvedValueOnce(Response.json(state));
    await run();
    for (const value of Object.values(proposal)) expect(out).toContain(value);
    expect(GAME_PLAN_USAGE).toContain('approve --revision');
    expect(GAME_PLAN_USAGE).not.toContain('--art-budget');
    // The daemon's record decides the next stage. Only a plan without numbered stages goes by the chat.
    expect(GAME_PLAN_USAGE).toMatch(/The current stage has to be ready to try or marked finished\. A plan without numbered stages goes by the last stage label/);
  });

  it('says what a plan needs to be approved when there is none to review', async () => {
    request.mockResolvedValueOnce(Response.json({ plan: { status: 'planning' } }));
    await run();
    expect(out).toContain('No plan to approve right now. A plan can be approved while it is complete and the latest reply of its chat, and no turn is running.');
    out = '';
    request.mockResolvedValueOnce(Response.json({ plan: { status: 'approved' } }));
    await run();
    expect(out).toBe('Plan: approved\n');
  });

  it('prints the complete review DTO in JSON', async () => {
    request.mockResolvedValueOnce(Response.json(state));
    await run('--json');
    expect(JSON.parse(out)).toEqual(state);
  });

  it.each([[], ['--revision', 'invalid'], ['--art-budget', '40', '--revision', revision]])(
    'rejects missing or malformed revisions and obsolete budget flags without calling the daemon (case %#)', async (...args) => {
      await run('approve', ...args, '--json');
      expect(request).not.toHaveBeenCalled();
      expect(JSON.parse(out).error.code).toBe('BAD_REQUEST');
    },
  );

  it('renders terminal controls as visible text before review', async () => {
    request.mockResolvedValueOnce(Response.json({ ...state, proposal: { ...proposal, content: 'Plan\x1b[2J\rhidden' } }));
    await run();
    expect(out).toContain('Plan\\u001b[2J\\u000dhidden');
  });

  it('rejects agents before validating flags or calling the daemon', async () => {
    vi.stubEnv('PIXO_TOOL_TOKEN', 'fixture');
    await run('approve', '--art-budget', '1', '--json');
    expect(request).not.toHaveBeenCalled();
    expect(JSON.parse(out).error.code).toBe('FORBIDDEN');
  });

  it('never posts an unreviewed replacement', async () => {
    request.mockResolvedValueOnce(Response.json(state));
    await run('approve', '--revision', 'f'.repeat(64), '--json');
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out).error.code).toBe('CONFLICT');
  });

  it('posts only the reviewed message and its unmodified content', async () => {
    request.mockResolvedValueOnce(Response.json(state)).mockResolvedValueOnce(Response.json({ plan: { status: 'approved' } }));
    await run('approve', '--revision', revision, '--json');
    expect(request).toHaveBeenCalledTimes(2);
    const [url, init] = request.mock.calls[1]!;
    expect(url).toBe(base + '/api/projects/p1/game-plan/approve');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ proposal: { messageId: proposal.messageId, content: proposal.content } });
  });

  describe('once it is approved', () => {
    const same: GamePlanFileState = { status: 'same', problem: null, changes: [], hash: 'a'.repeat(64) };
    const edited: GamePlanFileState = { status: 'changed', problem: null, hash: 'b'.repeat(64), changes: [
      { kind: 'edit', stageId: 's2', title: 'Storm', before: null, after: null }, { kind: 'drop', stageId: 's3', title: 'Dawn', before: null, after: null }] };
    const view = (file = same): GamePlanView => planView({ ...newPlanRecord(LIGHTHOUSE_PLAN)!, marks: { s1: { state: 'ready', runId: 'r1' } }, changes: [
      { id: 'c1', kind: 'edit', stageId: 's2', title: 'Storm', state: 'applied', at: 1, runId: 'r1', before: null, after: null, request: { messageId: 'm1', conversationId: 'k1', text: 'More wind please\x1b[2J' } },
      { id: 'c2', kind: 'drop', stageId: 's3', title: 'Dawn', state: 'waiting', at: 2, runId: 'r2', before: null, after: null, request: { messageId: 'm2', conversationId: 'k1', text: 'No dawn' } },
    ] }, { file, checkedByUser: false });
    const approved = (file?: GamePlanFileState) => Response.json({ plan: { status: 'approved' }, view: view(file) });
    const posted = () => request.mock.calls.map(([url, init]) => [String(url).slice(base.length), JSON.parse(String(init?.body))]);

    it('lists each stage with how far it has come, and each change with the message behind it', async () => {
      request.mockResolvedValueOnce(approved());
      await run();
      expect(out.trimEnd().split('\n')).toEqual([
        'Plan: approved',
        '1. Crossing [s1] built, the user is trying it',
        '2. Storm [s2] not started',
        '3. Dawn [s3] not started. waits for the user\'s yes to drop it',
        'Changes, newest first:',
        '- [c2] Dropped stage "Dawn" (waiting for the user\'s yes). The user said: "No dawn"',
        '- [c1] Changed stage "Storm" (in the plan). The user said: "More wind please\\u001b[2J"',
      ]);
      request.mockResolvedValueOnce(approved(edited));
      out = '';
      await run('--json');
      expect(JSON.parse(out)).toEqual({ plan: { status: 'approved' }, view: view(edited) });
    });

    it.each([
      [['change', 'take-back', 'c1'], 'changes/c1', { decision: 'take-back' }],
      [['stage', 'finish', 's1'], 'stages/s1', { finished: true }],
      [['stage', 'reopen', 's1'], 'stages/s1', { finished: false }],
      [['file', 'restore'], 'file', { resolution: 'restore' }],
    ])('sends the user\'s decision %j, and leaves an agent to ask', async (args, route, body) => {
      request.mockResolvedValueOnce(Response.json({ view: view() }));
      await run(...args);
      expect(posted()).toEqual([[`/api/projects/p1/game-plan/${route}`, body]]);
      expect(out).toContain('1. Crossing [s1] built, the user is trying it');
      vi.stubEnv('PIXO_TOOL_TOKEN', 'fixture');
      out = '';
      await run(...args, '--json');
      expect(request).toHaveBeenCalledTimes(1);
      expect(JSON.parse(out).error).toEqual({ code: 'FORBIDDEN', message: 'Only the user can decide about the plan. Ask them to do it on the Plan page.' });
      expect(process.exitCode).toBe(1);
    });

    it('shows the change it approves and says yes to that one only', async () => {
      const plan = view(), after = { title: 'Storm', text: 'Wind and hail.\n\nPictures: 40' };
      plan.changes = [{ ...plan.changes[1]!, state: 'waiting', after }, plan.changes[0]!];
      request.mockResolvedValueOnce(Response.json({ plan: { status: 'approved' }, view: plan })).mockResolvedValueOnce(Response.json({ view: view() }));
      await run('change', 'approve', 'c1');
      expect(request.mock.calls.map(([url, init]) => [String(url).slice(base.length), init?.body && JSON.parse(String(init.body))])).toEqual([
        ['/api/projects/p1/game-plan', undefined], ['/api/projects/p1/game-plan/changes/c1', { decision: 'approve', after }]]);
      expect(out).toMatch(/^Changed stage "Storm" \(waiting for the user's yes\)[^\n]*\nWind and hail\.\n\nPictures: 40\n1\. Crossing/u);
      // A stage to drop has no text after the change, and one that is gone is not asked about.
      request.mockReset().mockResolvedValueOnce(approved()).mockResolvedValueOnce(Response.json({ view: view() })).mockResolvedValueOnce(approved());
      out = '';
      await run('change', 'approve', 'c2', '--json');
      expect(JSON.parse(String(request.mock.calls[1]![1]?.body))).toEqual({ decision: 'approve', after: null });
      expect(JSON.parse(out)).toEqual({ view: view() });
      out = '';
      await run('change', 'approve', 'c9', '--json');
      expect(JSON.parse(out).error.code).toBe('NOT_FOUND');
      expect(request).toHaveBeenCalledTimes(3);
      request.mockReset();
      vi.stubEnv('PIXO_TOOL_TOKEN', 'fixture');
      await run('change', 'approve', 'c2', '--json');
      expect(request).not.toHaveBeenCalled();
    });

    it('shows the edit it accepts and says yes to that one only', async () => {
      request.mockResolvedValueOnce(approved(edited)).mockResolvedValueOnce(Response.json({ view: view() }));
      await run('file', 'accept');
      expect(request.mock.calls.map(([url, init]) => [String(url).slice(base.length), init?.body && JSON.parse(String(init.body))])).toEqual([
        ['/api/projects/p1/game-plan', undefined], ['/api/projects/p1/game-plan/file', { resolution: 'accept', hash: edited.hash }]]);
      expect(out).toMatch(/^openpixo-plan\.md was edited[\s\S]*- drops stage "Dawn"\n[\s\S]*1\. Crossing \[s1\]/u);
      // Nothing but the answer in JSON.
      request.mockReset().mockResolvedValueOnce(approved(edited)).mockResolvedValueOnce(Response.json({ view: view() }));
      out = '';
      await run('file', 'accept', '--json');
      expect(JSON.parse(out)).toEqual({ view: view() });
      // No edit, no question to the user.
      for (const file of [same, { ...same, status: 'missing' as const, hash: null }]) {
        request.mockReset().mockResolvedValueOnce(approved(file));
        out = '';
        await run('file', 'accept', '--json');
        expect(request).toHaveBeenCalledTimes(1);
        expect(JSON.parse(out).error).toMatchObject({ code: 'CONFLICT', message: expect.stringContaining(file.hash ? 'says what OpenPixo has' : 'is not in the game') });
      }
      request.mockReset();
      vi.stubEnv('PIXO_TOOL_TOKEN', 'fixture');
      await run('file', 'accept', '--json');
      expect(request).not.toHaveBeenCalled();
    });

    it('passes on why the daemon refused', async () => {
      request.mockResolvedValueOnce(Response.json({ error: { code: 'CONFLICT', message: 'This change is already built' } }, { status: 409 }));
      await run('change', 'take-back', 'c1', '--json');
      expect(JSON.parse(out)).toEqual({ error: { code: 'CONFLICT', message: 'This change is already built' } });
      expect(process.exitCode).toBe(1);
    });

    it('checks how the file reads, for an agent too', async () => {
      vi.stubEnv('PIXO_TOOL_TOKEN', 'fixture');
      const files: Array<[GamePlanFileState, string]> = [
        [same, 'openpixo-plan.md says what OpenPixo has.'],
        [{ ...same, status: 'missing' }, 'openpixo-plan.md is not in the game\'s folder. The next turn writes it again.'],
        [{ ...same, status: 'unreadable', problem: 'merge-conflict' }, 'openpixo-plan.md cannot be read as a plan: it holds merge conflict marks.'],
        [{ ...same, status: 'unreadable' }, 'openpixo-plan.md cannot be read as a plan: it is a folder or a link, not a file.'],
        [edited, 'openpixo-plan.md was edited and OpenPixo has not taken this in yet. The edit:\n- changes stage "Storm"\n- drops stage "Dawn"'],
      ];
      for (const [file, line] of files) {
        request.mockResolvedValueOnce(approved(file));
        out = '';
        await run('check');
        expect(out.trimEnd()).toBe(line);
      }
      // Reading is open to everyone on this machine, and this route takes no agent's token.
      for (const [, init] of request.mock.calls) expect(init?.headers).not.toHaveProperty('authorization');
      request.mockResolvedValueOnce(approved(edited));
      out = '';
      await run('check', '--json');
      expect(JSON.parse(out)).toEqual(edited);
      request.mockResolvedValueOnce(Response.json(state));
      out = '';
      await run('check', '--json');
      expect(JSON.parse(out).error.code).toBe('NOT_FOUND');
    });

    it('edits one passage with the agent\'s token, from the command line or a file', async () => {
      vi.stubEnv('PIXO_TOOL_TOKEN', 'fixture');
      const dir = await mkdtemp(path.join(tmpdir(), 'openpixo-plan-cli-')), file = path.join(dir, 'passage.md');
      try {
        request.mockImplementation(async () => Response.json({ file: edited }));
        await run('edit', '--find', 'Pictures: 3', '--replace', '');
        expect(out).toContain('- changes stage "Storm"');
        expect(request.mock.calls[0]![1]?.headers).toMatchObject({ authorization: 'Bearer fixture' });
        // PowerShell writes a byte order mark at the start of a file.
        await writeFile(file, '\uFEFF## Stage 4: Harbour\n\nThe boats "come" home.');
        await run('edit', '--find', '## Stage 4', '--prompt-file', file, '--json');
        expect(posted()).toEqual([
          ['/api/projects/p1/game-plan/edit', { find: 'Pictures: 3', replace: '' }],
          ['/api/projects/p1/game-plan/edit', { find: '## Stage 4', replace: '## Stage 4: Harbour\n\nThe boats "come" home.' }],
        ]);
        out = '';
        for (const args of [['--find', 'Wind'], ['--replace', 'Hail'], ['--find', 'Wind', '--prompt-file', path.join(dir, 'none.md')]]) await run('edit', ...args, '--json');
        expect(request).toHaveBeenCalledTimes(2);
        expect(out.match(/"error"/gu)).toHaveLength(3);
      } finally { await rm(dir, { recursive: true, force: true }); }
    });

    it.each([['change', 'c1'], ['change', 'approve'], ['stage', 'done', 's1'], ['file'], ['files', 'accept']])('explains itself instead of guessing (case %#)', async (...args) => {
      await run(...args, '--json');
      expect(request).not.toHaveBeenCalled();
      expect(JSON.parse(out).error.message).toContain('game plan change approve|take-back <changeId>');
    });
  });
});
