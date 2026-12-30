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
    // Builders sat still for ten minutes while the big moment nobody had watched stayed weak (r2, 2026-12-30).
    expect(checker).toContain('watch the moment players will remember in motion');
    expect(checker).toContain('A finding is gone when you have looked at the same moment again');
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
    for (const input of [{}, { gameSetup: { perspective: 'isometric-3d' } }, { gameSetup: { perspective: 'isometric-2d', architecture: { world: 'board' } } },
      { ...planned, gameSetup: { perspective: 'top-down-2d' } }] as const) {
      const prompt = composeOpenPixoGamePrompt({ ...input, workers } as Parameters<typeof composeOpenPixoGamePrompt>[0]);
      expect(prompt).not.toContain('## Isometric places');
      // Every flat game may have a board or a road in a picture it shows, and then the command finds it there.
      expect(prompt.replaceAll('game map <name> --over', '')).not.toContain('game map');
    }
    expect(composeOpenPixoGamePrompt({ gameSetup: { perspective: 'isometric-2d' }, sessionMode: 'plan' })).not.toContain('## Isometric places');
  });

  it('has painted side-view places laid out as maps, whoever orders their ground', () => {
    const planned = { gamePlan: { status: 'approved', approvedPlan: '横版平台跳跃，手绘风。' } } as unknown as Parameters<typeof composeOpenPixoGamePrompt>[0];
    for (const input of [planned, { gameSetup: { perspective: 'side-2d' } } as const, { gameSetup: { perspective: 'side-2d', art: { direction: 'hand-painted' } } } as const]) for (const lean of [false, true]) {
      const prompt = composeOpenPixoGamePrompt({ ...input, workers, lean });
      expect(prompt).toContain('## Side-view places');
      expect(prompt).toContain('pixo game map <name>');
      expect(prompt).toContain('references/side-view-map.md');
      expect(prompt).not.toContain('## Isometric places');
      expect(renderGameWorkerGuide('art', { ...input, lean })).toContain('references/side-view-map.md');
      expect(renderGameWorkerGuide('checker', { ...input, lean })).not.toContain('side-view-map.md');
    }
    // Pixels do not survive being bent, and a board or another view has no ground to run along.
    for (const input of [{}, { gameSetup: { perspective: 'side-2d', art: { pixelSize: 16 } } }, { gameSetup: { perspective: 'side-2d', architecture: { world: 'board' } } }, { gameSetup: { perspective: 'isometric-2d' } },
      { ...planned, gameSetup: { perspective: 'top-down-2d' } }] as const) {
      expect(composeOpenPixoGamePrompt({ ...input, workers } as Parameters<typeof composeOpenPixoGamePrompt>[0])).not.toContain('side-view-map.md');
    }
    expect(composeOpenPixoGamePrompt({ gameSetup: { perspective: 'side-2d' }, sessionMode: 'plan' })).not.toContain('## Side-view places');
    // A plan that rules pixel art out is about a painted game.
    const says = (approvedPlan: string) => composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', approvedPlan }, workers } as unknown as Parameters<typeof composeOpenPixoGamePrompt>[0]).includes('## Side-view places');
    for (const plan of ['A side-scrolling platformer in soft paint, no pixel art.', 'A platformer. Not pixel-art, hand-painted.', 'A non-pixel-art platformer.', '横版跑酷，手绘风，不是像素风。', '横版跑酷，水彩，不要像素画。', '横版平台跳跃，画面 1280×720 像素。']) expect([plan, says(plan)]).toEqual([plan, true]);
    for (const plan of ['A pixel art platformer.', '横版平台跳跃，16 位像素风。', 'A top-down farm.']) expect([plan, says(plan)]).toEqual([plan, false]);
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
