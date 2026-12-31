import { describe, expect, it } from 'vitest';
import type { GamePlanView, GameStageView } from '@openpixo/contracts';
import { firstLacks, nextStageOffer, planStageReview, turnToGoOnFrom } from '../../../src/runtime/chat/next-stage';
import type { ChatMessage } from '../../../src/types';
import { planChange, planFile, planStage, planView, waitingPlanView } from '../../helpers/game-plan';

const approved = { status: 'approved' as const, startedAt: 1, approvedAt: 2 };

describe('nextStageOffer', () => {
  it('offers the stage after a labelled build reply of an approved plan', () => {
    expect(nextStageOffer(approved, '阶段 2 / 共 4：敌人与升级\n做好了\n阶段完成。')).toEqual({ stage: 3, total: 4, locale: 'zh-CN' });
  });

  it('offers the next stage when the runtime streamed progress notes before the report', () => {
    const reply = '正在等待 `iron-slime.png` 生成完成……\n\n正在运行阶段 1 真实输入试玩……\n\n\n阶段 1 / 共 6：可玩的战斗房\n\n做好了\n阶段完成。';
    expect(nextStageOffer({ ...approved, stageCount: 6 }, reply)).toEqual({ stage: 2, total: 6, locale: 'zh-CN' });
  });

  it('offers nothing while planning, without a label, or after the last stage', () => {
    expect(nextStageOffer({ status: 'planning', startedAt: 1 }, '阶段 2 / 共 4：x')).toBeNull();
    expect(nextStageOffer(approved, 'Stage 1 of 3: Still testing')).toBeNull();
    expect(nextStageOffer(approved, '剑光改亮了。')).toBeNull();
    expect(nextStageOffer(approved, 'Stage 4 of 4: the boss')).toBeNull();
    expect(nextStageOffer(null, '阶段 1 / 共 3：x')).toBeNull();
  });
});

describe('the first things a screen lacks', () => {
  it.each([
    ['城墙、木门。', '城墙、木门', false],
    ['连续城墙与木门、蓝棚和挂旗围栏、商会招牌和门前货箱、街边矮墙、灯柱双摊车', '连续城墙与木门、蓝棚和挂旗围栏、商会招牌和门前货箱、街边矮墙', true],
    ['the city wall, the wooden gate, the blue awning of the smith, two carts, trees', 'the city wall, the wooden gate, the blue awning of the smith', true],
    // Nowhere to cut it.
    ['翼'.repeat(40), `${'翼'.repeat(30)}…`, false],
  ])('keeps whole things of %s', (lacks, list, more) => {
    expect(firstLacks(lacks)).toEqual({ list, more });
  });
});

describe('nextStageOffer with the plan the app keeps', () => {
  const reply = 'The rain is heavier now.';
  const plan = (states: GameStageView['state'][], over: Partial<GamePlanView> = {}, missing: GameStageView['missing'] = []): GamePlanView => {
    const stages = states.map((state, i) => planStage(`s${i + 1}`, { state, missing: state === 'doing' ? missing : [] }));
    const current = stages.find((stage) => stage.state === 'doing' || stage.state === 'ready') ?? stages.find((stage) => stage.state === 'todo');
    return planView({ stages, currentStageId: current?.id ?? null, ...over });
  };

  it('goes on from the stage the user is trying to the next one that is not started', () => {
    expect(nextStageOffer(approved, reply, plan(['done', 'ready', 'todo', 'todo']))).toEqual({ stage: 3, total: 4, locale: 'en' });
    // Stage 3 was built before the user went back to stage 2.
    expect(nextStageOffer(approved, reply, plan(['done', 'ready', 'done', 'todo'], { locale: 'zh-CN' }))).toEqual({ stage: 4, total: 4, locale: 'zh-CN' });
  });

  it('offers the current stage itself once the user marked the one before it finished', () => {
    expect(nextStageOffer(approved, reply, plan(['done', 'todo', 'todo']))).toEqual({ stage: 2, total: 3, locale: 'en' });
  });

  it('does not offer a stage in the conversation that builds it', () => {
    const view = plan(['done', 'todo'], { locale: 'zh-CN' });
    expect(nextStageOffer(approved, '好的。\n\n阶段 2 / 共 2：点亮魔法小镇\n\n按这份清单开始制作吗？', view)).toBeNull();
    expect(nextStageOffer(approved, '阶段 1 / 共 2：骑上扫帚\n\n阶段完成。', view)).toMatchObject({ stage: 2 });
  });

  it('offers nothing while something agreed for the stage being tried is not built yet', () => {
    const change = (stageId: string) => plan(['done', 'ready', 'todo'], { changes: [planChange('c1', { stageId, work: 'build' })] });
    expect(nextStageOffer(approved, reply, change('s2'))).toBeNull();
    expect(nextStageOffer(approved, reply, change('s1'))).toMatchObject({ stage: 3 });
  });

  it('counts the stages of the plan, not of the reply', () => {
    // A stage waits for a yes: it is not one of them yet.
    const view = plan(['ready', 'todo']);
    expect(nextStageOffer({ ...approved, stageCount: 3 }, 'Stage 1 of 3: Run\nStage complete.', view)).toMatchObject({ stage: 2, total: 2 });
  });

  it('makes the offer when the AI called the stage complete too early, and says what it lacks', () => {
    const view = plan(['done', 'doing', 'todo'], {}, ['playtest', 'comparison']);
    expect(nextStageOffer(approved, reply, view)).toMatchObject({ stage: 3 });
    expect(planStageReview(view)).toBe('needs-replay');
    expect(planStageReview(plan(['doing'], {}, ['built-note']))).toBe('needs-record');
    expect(planStageReview(plan(['doing'], {}, ['comparison']))).toBe('needs-comparison');
    expect(planStageReview(plan(['ready', 'todo']))).toBe('ready');
  });

  it.each([
    ['a stage that is not built yet', plan(['done', 'doing', 'todo'])],
    ['a plan nothing was built from yet', plan(['todo', 'todo'])],
    ['the last stage', plan(['done', 'ready'])],
    ['a finished plan', plan(['done', 'done'])],
    ['a plan with a question for the user', waitingPlanView()],
    ['a plan file edited outside', plan(['ready', 'todo'], { file: planFile({ status: 'changed' }) })],
  ])('offers nothing for %s', (_name, view) => {
    expect(nextStageOffer(approved, reply, view)).toBeNull();
  });

  it('offers nothing after a turn that failed or still runs, or before the approval', () => {
    const view = plan(['ready', 'todo']);
    const after = (runStatus: ChatMessage['runStatus'], content = '') => nextStageOffer(approved, turnToGoOnFrom({ role: 'assistant', content, runStatus }), view);
    expect(after('failed')).toBeNull();
    expect(after('running')).toBeNull();
    expect(nextStageOffer(approved, turnToGoOnFrom(undefined), view)).toBeNull();
    // Stopped by the user, even before its first word: the stage is as ready as it was.
    expect(after('canceled')).toMatchObject({ stage: 2 });
    expect(after('canceled', 'Stage 1 of 2: Run')).toMatchObject({ stage: 2 });
    expect(nextStageOffer({ status: 'planning', startedAt: 1 }, reply, view)).toBeNull();
  });
});
