import { describe, expect, it } from 'vitest';
import { nextStageOffer } from '../../../src/runtime/chat/next-stage';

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
