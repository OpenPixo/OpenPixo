import { describe, expect, it } from 'vitest';
import { approvedVisualTarget } from '../src/api/game-visual.js';
import { parseGameStageLabel, finishedGameStage } from '../src/api/game-stage.js';
import { GAME_PLAN_RECORD_MAX_CHARS, gamePlanProposal, gamePlanProposalProblem } from '../src/api/game-plan.js';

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
  });

  it('requires the complete proposal on a successful turn and preserves the exact message', () => {
    expect(gamePlanProposal(turn)).toMatchObject({ messageId: 'msg', content: turn.content });
    for (const runStatus of ['failed', 'canceled', 'running', undefined]) expect(gamePlanProposal({ ...turn, runStatus })).toBeNull();
    expect(gamePlanProposal({ ...turn, role: 'user' })).toBeNull();
    for (const content of ['Hello', 'Step 4 of 5: Plan', turn.content.slice(0, -2),
      turn.content.replace('Stage 2', 'Stage 4'), turn.content.replace('Step 4', 'Step 3'),
      turn.content.replace('Gameplay target:', 'Gameplay target: ../'),
      turn.content.replace('Jump', 'x'.repeat(GAME_PLAN_RECORD_MAX_CHARS)), turn.content + '\n<question-form>']) {
      expect(gamePlanProposal({ ...turn, content })).toBeNull();
    }
    const zh = '第 4 步 / 共 5 步：计划\n阶段 1：跳\n阶段 2：战斗\n阶段 3：结局\n等待批准。';
    expect(gamePlanProposal({ ...turn, content: zh })).toMatchObject({ content: zh });
  });

  /** A complete proposal of `length` characters with a host marker first, like Gemini 4 Neon's step 4 reply. */
  const proposalOf = (length: number) => `<pixo-done key="k"/>\n${turn.content.replace('Jump', 'x'.repeat(length - 21 - (turn.content.length - 'Jump'.length)))}`;

  it('offers a plan of 8,700 characters, which the 8,000 limit refused (2026-12-16)', () => {
    const ricochet = proposalOf(8700);
    expect(ricochet).toHaveLength(8700);
    expect(gamePlanProposal({ ...turn, content: ricochet })).toMatchObject({ messageId: 'msg', content: ricochet, stageCount: 3 });
    expect(gamePlanProposalProblem({ ...turn, content: ricochet })).toBeNull();
  });

  it('says why a complete proposal over the recorded length is not offered, instead of nothing', () => {
    const long = proposalOf(GAME_PLAN_RECORD_MAX_CHARS + 700);
    expect(long).toHaveLength(16700);
    expect(gamePlanProposal({ ...turn, content: long })).toBeNull();
    expect(gamePlanProposalProblem({ ...turn, content: long })).toEqual({ reason: 'too-long', length: 16700, max: 16000 });
    // An offered proposal, an unfinished turn and a long reply that is not a proposal have nothing to explain.
    expect(gamePlanProposalProblem(turn)).toBeNull();
    for (const runStatus of ['failed', 'running']) expect(gamePlanProposalProblem({ ...turn, content: long, runStatus })).toBeNull();
    expect(gamePlanProposalProblem({ ...turn, content: 'x'.repeat(GAME_PLAN_RECORD_MAX_CHARS + 1000) })).toBeNull();
    expect(gamePlanProposalProblem({ ...turn, content: long.replace('Ready for approval.', 'Thoughts?') })).toBeNull();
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
