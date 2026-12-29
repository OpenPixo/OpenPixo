import { describe, expect, it } from 'vitest';
import {
  composeOpenPixoGamePrompt,
  GAME_WAITING_BLOCK_HEADING,
  GAME_WORKERS_BLOCK_HEADING,
  renderGameWorkerGuide,
  renderGameWorkersBlock,
} from '../src/index.js';

const NOTE = 'Start a worker with `spawn_agent`.';
const WAIT = 'Wait once with `write_stdin`.';
const workers = { note: NOTE, art: true, checker: true };

describe('workers in the main prompt', () => {
  it('says which jobs go to a worker, how to start one, and what stays with the main agent', () => {
    const prompt = composeOpenPixoGamePrompt({ workers, waitNote: WAIT });
    expect(prompt).toContain(GAME_WORKERS_BLOCK_HEADING);
    expect(prompt).toContain('pixo game worker art');
    expect(prompt).toContain('pixo game worker checker');
    expect(prompt).toContain('pixo game freeze --json');
    expect(prompt).toContain(NOTE);
    expect(prompt).toContain(`${GAME_WAITING_BLOCK_HEADING}\n\n${WAIT}`);
    expect(prompt).toContain('You keep the code, the plan, the to-do list and the chat.');
    // Art still waits for the user, whoever draws it.
    expect(prompt).toContain('comes before the art worker starts');
  });

  it('offers only the workers a run can use, and none to a runtime without them', () => {
    const checker = renderGameWorkersBlock({ note: NOTE, art: false, checker: true });
    expect(checker).toContain('**Checker**: when a stage is built, or a round of changes the user asked for after one');
    expect(checker).not.toContain('**Art worker**');
    const art = renderGameWorkersBlock({ note: NOTE, art: true, checker: false });
    expect(art).toContain('**Art worker**');
    expect(art).not.toContain('game freeze');
    expect(renderGameWorkersBlock({ note: NOTE, art: false, checker: false })).toBe('');
    expect(composeOpenPixoGamePrompt({})).not.toContain(GAME_WORKERS_BLOCK_HEADING);
  });

  it('has isometric places laid out as maps, and their pieces painted over the kit, whoever does it', () => {
    // 堕天, 2026-12-28: planned in chat, so no view was ever chosen. Three helpers drew plain sheets, because their brief ordered sheets.
    const planned = { gamePlan: { status: 'approved', approvedPlan: '固定斜俯视、暗黑哥特像素美术。' } } as unknown as Parameters<typeof composeOpenPixoGamePrompt>[0];
    for (const input of [planned, { gameSetup: { perspective: 'isometric-2d' } } as const]) for (const lean of [false, true]) {
      const prompt = composeOpenPixoGamePrompt({ ...input, workers, lean });
      expect(prompt).toContain('pixo game map <name>');
      expect(prompt).toContain('references/isometric-map.md');
      expect(prompt).toContain('never a plain sheet of buildings or props');
      const guide = renderGameWorkerGuide('art', { ...input, lean });
      expect(guide).toContain('pixo asset iso layout');
      expect(guide).toContain('also when the brief asks for a sheet');
      expect(renderGameWorkerGuide('checker', { ...input, lean })).not.toContain('asset iso');
    }
    for (const input of [{}, { gameSetup: { perspective: 'side-2d' } }, { gameSetup: { perspective: 'isometric-3d' } }, { gameSetup: { perspective: 'isometric-2d', architecture: { world: 'board' } } },
      { ...planned, gameSetup: { perspective: 'top-down-2d' } }] as const) {
      expect(composeOpenPixoGamePrompt({ ...input, workers } as Parameters<typeof composeOpenPixoGamePrompt>[0])).not.toContain('game map');
    }
    expect(composeOpenPixoGamePrompt({ gameSetup: { perspective: 'isometric-2d' }, sessionMode: 'plan' })).not.toContain('## Isometric places');
  });

  it('leaves both out where nothing may be built', () => {
    const plan = composeOpenPixoGamePrompt({ workers, waitNote: WAIT, sessionMode: 'plan' });
    expect(plan).not.toContain(GAME_WORKERS_BLOCK_HEADING);
    expect(plan).not.toContain(GAME_WAITING_BLOCK_HEADING);
  });
});

describe('what a worker is told', () => {
  it('gives the art worker the picture rules and keeps it to the approved list', () => {
    const guide = renderGameWorkerGuide('art', { baseDir: 'C:/games/fox', waitNote: WAIT, mediaContractBlock: '## Pictures\n\nOrder with media generate.' });
    expect(guide).toContain('# Art worker');
    expect(guide).toContain('"C:/games/fox"');
    expect(guide).toContain('Make nothing beyond it.');
    expect(guide).toContain('Change no code');
    expect(guide).toContain('Order with media generate.');
    expect(guide).toContain(WAIT);
    expect(guide).not.toContain('# Checker');
  });

  // Test round of 2026-12-29: 25 pictures ordered five at a time, and full-size files opened until each step took two minutes.
  it('has the art worker order everything at once and judge it on the small overview', () => {
    const guide = renderGameWorkerGuide('art', { waitNote: WAIT });
    expect(guide).toMatch(/order every picture that does not depend on another at once, not group by group/);
    expect(guide).toMatch(/Judge the finished pictures on the `overview` that `media wait` ends with/);
    expect(guide).toMatch(/Open a full-size file only for a doubt the overview leaves/);
    expect(guide).not.toContain('Look at each finished picture');
    const main = composeOpenPixoGamePrompt({ workers, waitNote: WAIT });
    expect(main).toContain('put in those that are there without waiting for the last one');
  });

  it('keeps the checker on the copy and away from the game', () => {
    const guide = renderGameWorkerGuide('checker', { waitNote: WAIT });
    expect(guide).toContain('Add `--frozen <id>` to every `game verify` and `game playtest`');
    expect(guide).toContain("Change nothing in the game's folder.");
    expect(guide).toContain('Report only what you saw happen');
    expect(guide).not.toContain('# Art worker');
  });

  // 堕天, 2026-12-29: three checkers played a stage to its end and none looked at how it moved. A worker sees no list of skills.
  it.each([true, false])('has the checker watch the game move, by the skill where this run has it (lean: %s)', (lean) => {
    const guide = renderGameWorkerGuide('checker', { lean, reviewSkillPath: '.pixo-skills/game-feel-review-1/SKILL.md' });
    expect(guide).toMatch(/watch it move[^\n]+Read `\.pixo-skills\/game-feel-review-1\/SKILL\.md` and go by it\.[^\n]+`burst`[^\n]+busiest moment/u);
    expect(renderGameWorkerGuide('checker', { lean })).not.toContain('SKILL.md');
    expect(renderGameWorkerGuide('art', { lean, reviewSkillPath: 'x/SKILL.md' })).not.toContain('x/SKILL.md');
  });

  it.each(['art', 'checker'] as const)('tells the %s worker nothing about workers, plans or the user\'s approvals of its own', (role) => {
    const guide = renderGameWorkerGuide(role, { workers, waitNote: WAIT });
    expect(guide).not.toContain(GAME_WORKERS_BLOCK_HEADING);
    expect(guide).toContain('Start no agents of your own.');
    expect(guide).toContain('never ask the user anything, and never approve or raise a limit');
  });
});
