import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME_PLAN_USAGE, runGamePlanCli } from '../../src/game/plan-cli.js';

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
});
