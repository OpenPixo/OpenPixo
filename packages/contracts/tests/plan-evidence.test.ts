import { describe, expect, it } from 'vitest';
import { approvedVisualTarget } from '../src/api/game-visual.js';
import { GAME_STAGE_MAX, parseGameStageLabel, finishedGameStage } from '../src/api/game-stage.js';
import { GAME_PLAN_RECORD_MAX_CHARS, gamePlanProposal, gamePlanProposalCheck } from '../src/api/game-plan.js';
import { gamePlanDraft } from '../src/api/game-plan-file.js';

describe('explicit planning evidence', () => {
  const turn = {
    role: 'assistant', id: 'msg', runStatus: 'succeeded',
    content: 'Step 4 of 5: Plan\nReject concept/left.png\nGameplay target: concept/right.png\nStage 1: Jump\nStage 2: Fight\nStage 3: Win\nReady for approval.',
  };

  it('reads only the explicitly selected image', () => {
    expect(approvedVisualTarget(turn.content)).toBe('concept/right.png');
    expect(approvedVisualTarget('Reject concept/left.png')).toBeUndefined();
    expect(approvedVisualTarget('画面目标：`concept/右.png`')).toBe('concept/右.png');
    expect(approvedVisualTarget('Gameplay target: concept/left.png\nGameplay target: concept/right.png')).toBeUndefined();
    // Any image inside the project, such as the user's own reference; never outside it.
    expect(approvedVisualTarget('画面目标：references/ui/combat-hud.png')).toBe('references/ui/combat-hud.png');
    for (const outside of ['/abs/hud.png', 'C:/hud.png', '../hud.png', 'hud.gif', 'references/ui/']) {
      expect(approvedVisualTarget('Gameplay target: ' + outside)).toBeUndefined();
    }
  });

  it('requires the complete proposal on a successful turn and preserves the exact message', () => {
    expect(gamePlanProposal(turn)).toMatchObject({ messageId: 'msg', content: turn.content });
    for (const runStatus of ['failed', 'canceled', 'running', undefined]) expect(gamePlanProposal({ ...turn, runStatus })).toBeNull();
    expect(gamePlanProposal({ ...turn, role: 'user' })).toBeNull();
    for (const content of ['Hello', 'Step 4 of 5: Plan', turn.content.slice(0, -2),
      turn.content.replace('Stage 2', 'Stage 4'),
      turn.content.replace('Gameplay target:', 'Gameplay target: ../'),
      turn.content.replace('Jump', 'x'.repeat(GAME_PLAN_RECORD_MAX_CHARS)), turn.content + '\n<question-form>']) {
      expect(gamePlanProposal({ ...turn, content })).toBeNull();
    }
    const zh = '第 4 步 / 共 5 步：计划\n阶段 1：跳\n阶段 2：战斗\n阶段 3：结局\n等待批准。';
    expect(gamePlanProposal({ ...turn, content: zh })).toMatchObject({ content: zh });
  });

  it('offers a plan of 8,700 characters, which the 8,000 limit refused (2026-12-16)', () => {
    const content = turn.content.replace('Jump', 'x'.repeat(8700 - (turn.content.length - 'Jump'.length)));
    expect(content).toHaveLength(8700);
    expect(gamePlanProposalCheck({ ...turn, content })).toMatchObject({ proposal: { messageId: 'msg', content, stageCount: 3 }, problems: [] });
  });

  it('says why a reply that reads as a plan cannot be approved, every reason at once', () => {
    const check = (content: string) => gamePlanProposalCheck({ ...turn, content });
    // Not a plan at all: no reasons, nothing to show.
    for (const content of ['Hello', 'Step 4 of 5: Plan', 'Step 4 of 5: Plan\nWhich engine?', turn.content + '\n<question-form>']) {
      expect(check(content)).toEqual({ proposal: null, problems: [] });
    }
    expect(gamePlanProposalCheck({ ...turn, runStatus: 'failed' })).toEqual({ proposal: null, problems: [] });
    // The 合兵守堤 revision: too long, and a target the old folder rule refused is fine now.
    const long = '第 4 步 / 共 5 步：计划\n画面目标：references/ui/combat-hud.png\n阶段 1：棋盘\n阶段 2：经济\n阶段 3：潮汐\n'
      + '说明'.repeat(GAME_PLAN_RECORD_MAX_CHARS / 2) + '\n等待批准。';
    expect(check(long)).toEqual({ proposal: null, problems: [{ code: 'too-long', length: long.length, max: GAME_PLAN_RECORD_MAX_CHARS }] });
    expect(check(long.replace('说明'.repeat(GAME_PLAN_RECORD_MAX_CHARS / 2), '说明')).proposal).toMatchObject({ visualTarget: 'references/ui/combat-hud.png', stageCount: 3 });
    // Numbered stages and the approval line make it the plan, whatever stands above them.
    expect(check(turn.content.replace('Step 4 of 5: Plan', 'Here is the plan')).proposal).toMatchObject({ stageCount: 3 });
    expect(check(turn.content.replace('Ready for approval.', 'Please approve.')).problems).toEqual([{ code: 'ending' }]);
    expect(check(turn.content.replace(/^Stage .*\n/gmu, '')).problems).toEqual([{ code: 'stages', found: 0, max: GAME_STAGE_MAX }]);
    expect(check(turn.content.replace('Stage 2', 'Stage 4')).problems).toEqual([{ code: 'stage-numbers' }]);
    expect(check(turn.content.replace('concept/right.png', 'concept/right.png (picked)')).problems)
      .toEqual([{ code: 'visual-target', reason: 'path', target: 'concept/right.png (picked)' }]);
    expect(check(turn.content.replace('Gameplay target:', 'Gameplay target: ../')).problems)
      .toEqual([{ code: 'visual-target', reason: 'path', target: '../ concept/right.png' }]);
    expect(check(turn.content.replace('Stage 1:', 'Gameplay target: concept/left.png\nStage 1:')).problems)
      .toEqual([{ code: 'visual-target', reason: 'several' }]);
    // Words in front of the label are the agent's notes on its work, not a missing label.
    expect(check('Here it is\n' + turn.content.replace('Stage 2', 'Stage 4').replace('Ready for approval.', 'Please approve.')).problems)
      .toEqual([{ code: 'ending' }, { code: 'stage-numbers' }]);
  });

  // Magpie Market runs, 2026-12-22: the user asked for two stages, two agents wrote two, and
  // neither plan could be approved. The recommended count is advice to the agent, not a rule.
  it('accepts as many stages as the user asked for, up to the most a stage label can name', () => {
    const plan = (count: number) => ['Step 4 of 5: Plan', ...Array.from({ length: count }, (_, i) => `Stage ${i + 1}: Part ${i + 1}`),
      'Ready for approval.'].join('\n');
    const check = (content: string) => gamePlanProposalCheck({ ...turn, content });
    for (const count of [1, 2, 3, 7, GAME_STAGE_MAX]) expect(check(plan(count)).proposal, `${count} stages`).toMatchObject({ stageCount: count });
    expect(check(plan(GAME_STAGE_MAX + 1)).problems).toEqual([{ code: 'stages', found: GAME_STAGE_MAX + 1, max: GAME_STAGE_MAX }]);
    expect(check('第 4 步 / 共 5 步：计划\n阶段 1 / 共 2：第一夜\n阶段 2 / 共 2：第二夜\n等待批准。').proposal).toMatchObject({ stageCount: 2 });
  });

  it('names a stage line it cannot read instead of offering a plan with fewer stages', () => {
    const problems = (stages: string) => gamePlanProposalCheck({ ...turn, content: `Step 4 of 5: Plan\n${stages}\nReady for approval.` }).problems;
    for (const line of ['Stage 2 – Fight', 'Stage 2 (optional): Fight', 'Stage 2', '阶段 2、战斗']) {
      expect(problems(`Stage 1: Jump\n- **${line}**`)).toEqual([{ code: 'stage-line', line }]);
    }
    // Sentences about a stage are not stage lines, and neither is a second mention of a listed one.
    expect(problems('Stage 1: Jump\nStage 2 can wait until you ask for it.')).toEqual([]);
    expect(problems('Stage 1: Jump\nStage 2: Fight\nStage 2 – what it adds')).toEqual([]);
  });

  it('handles greetings and requires separate stage completion evidence', () => {
    const label = { stage: 1, total: 4, locale: 'en' };
    const heading = 'Hello!\n\n## Stage 1 of 4: Jump';
    expect(parseGameStageLabel(heading)).toEqual(label);
    expect(finishedGameStage(heading)).toBeNull();
    expect(finishedGameStage(heading + '\nStage complete.')).toEqual(label);
    expect(finishedGameStage('你好！\n阶段 2 / 共 4：地图\n阶段完成。')).toEqual({ stage: 2, total: 4, locale: 'zh-CN' });
  });
});

describe('a plan that waits for its yes, as a page to read', () => {
  const said = (content: string) => ({ id: 'msg', role: 'assistant', runStatus: 'succeeded', content });
  const plan = 'I looked at your three pictures first.\n\n# Game plan: Night Bakery\n\nGameplay target: concept/oven.png\n\nBake until the moon goes down.\n\n'
    + 'Stage 1: The oven\n\nYou knead, bake and sell.\n\nStage 2: The moon\n\nThe moon wants bread too.\n\n## Notes for the builder\n\nTen images for stage 1.\n\nReady for approval.';

  it('leaves out what is not for the reader', () => {
    expect(gamePlanDraft(said(plan))).toEqual({
      title: 'Night Bakery', picture: 'concept/oven.png', notes: 'Ten images for stage 1.',
      text: 'Bake until the moon goes down.\n\nStage 1: The oven\n\nYou knead, bake and sell.\n\nStage 2: The moon\n\nThe moon wants bread too.',
    });
  });

  it('is there for a plan that cannot be approved yet, and for no other reply', () => {
    expect(gamePlanDraft(said(plan.replace('Ready for approval.', 'Tell me what you think.')))?.title).toBe('Night Bakery');
    expect(gamePlanDraft(said('Which of the two looks do you like better?'))).toBeNull();
    expect(gamePlanDraft(null)).toBeNull();
  });
});
