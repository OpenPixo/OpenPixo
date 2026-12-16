import { describe, expect, it } from 'vitest';
import { finishedGameStage, nextGameStage, parseGameStageLabel, renderNextStageKickoff } from '../src/api/game-stage.js';

describe('a build reply\'s stage label', () => {
  it('reads the label the agent opens a build reply with, in either language', () => {
    expect(parseGameStageLabel('阶段 2 / 共 4：敌人与升级\n\n做好了')).toEqual({ stage: 2, total: 4, locale: 'zh-CN' });
    expect(parseGameStageLabel('**阶段 1/共 3: 能玩的最小版本**')).toEqual({ stage: 1, total: 3, locale: 'zh-CN' });
    expect(parseGameStageLabel('## Stage 3 of 5: the boss')).toEqual({ stage: 3, total: 5, locale: 'en' });
  });

  it('does not read the plan\'s list of stages as a built stage', () => {
    const plan = '第 4 步 / 共 5 步：计划\n\n阶段 1 / 共 3：能动的剑修\n阶段 2 / 共 3：敌潮';
    expect(parseGameStageLabel(plan)).toBeNull();
    expect(parseGameStageLabel('Here is the plan.\n\nStage 1 of 3: the core loop')).toBeNull();
  });

  it('ignores planning steps, impossible numbers and replies without a label', () => {
    expect(parseGameStageLabel('第 2 步 / 共 5 步：画风')).toBeNull();
    expect(parseGameStageLabel('阶段 5 / 共 3：x')).toBeNull();
    expect(parseGameStageLabel('剑光改亮了。')).toBeNull();
    expect(parseGameStageLabel(null)).toBeNull();
  });

  it('finds a finished stage\'s label after progress notes streamed into the same reply', () => {
    // Antigravity joins its interim messages and the final report into one reply (Ricochet Dungeon, 2026-12-16).
    const zh = [
      '正在等待 `telegraph-vfx-sheet.png` 与 `iron-slime.png` 生成完成……',
      '继续等待 `telegraph-vfx-sheet.png` 与 `iron-slime.png` 完成……',
      '', '正在运行阶段 1 真实输入试玩（拖拽蓄力、发射弹射）……', '', '',
      '阶段 1 / 共 6：可玩的苔藓古墓战斗房', '',
      '已完成阶段 1 全部美术生成、场景实现、对照校验与实机试玩。', '', '### 本阶段生成与接入的资产', '- 铁甲史莱姆', '',
      '阶段完成。', '', '<question-form id="next">{"questions":[]}</question-form>', '',
    ].join('\n');
    expect(finishedGameStage(zh)).toEqual({ stage: 1, total: 6, locale: 'zh-CN' });
    const en = [
      'Waiting for `concept/layout-upgrade.png` and `concept/layout-result.png` to finish rendering.',
      'Running Stage 2 full-loop playtest (room clear, Upgrade overlay, Boss 1).', '',
      'Running final clean real-input playtest.', '',
      'Stage 2 of 6: Complete Environment 1 (Rooms 1–5 + Catacomb Warden Boss)', '',
      'Stage 2 is built, verified, and playtested.', '', '### What Changed', '- Stage 3 of 6: the foundry comes next', '',
      'Stage complete.',
    ].join('\n');
    expect(finishedGameStage(en)).toEqual({ stage: 2, total: 6, locale: 'en' });
    // Stage 4 of the same run: the report began right after the last note, with no blank line.
    const tight = 'Running clean Room 1 playtest on the final build.\nCompleting clean Room 1 playtest across launch and restart.\n'
      + 'Stage 4 of 6: Environment 3 (Arcane Crystal Sanctum)\n\nAll rooms built.\n\nStage complete.';
    expect(finishedGameStage(tight)).toEqual({ stage: 4, total: 6, locale: 'en' });
  });

  it('still requires the completion line and a label that opens its own line', () => {
    expect(finishedGameStage('Running the playtest.\n\nStage 2 of 6: Rooms\n\nAll built.')).toBeNull();
    expect(finishedGameStage('Running the playtest. Stage 2 of 6: Rooms are done.\nStage complete.')).toBeNull();
    expect(finishedGameStage('Rooms are done.\n\nStage complete.')).toBeNull();
  });

  it('names the next stage, or none after the last', () => {
    expect(nextGameStage(null, 'zh-CN')).toEqual({ stage: 1, total: null, locale: 'zh-CN' });
    expect(nextGameStage({ stage: 2, total: 4, locale: 'en' }, 'zh-CN')).toEqual({ stage: 3, total: 4, locale: 'en' });
    expect(nextGameStage({ stage: 4, total: 4, locale: 'en' }, 'en')).toBeNull();
    expect(renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' })).toBe('Continuing in this new conversation: Stage 1 is built and confirmed. Build stage 2 of 3 of the approved plan.');
    expect(renderNextStageKickoff({ stage: 4, total: 6, locale: 'zh-CN' })).toBe('在这个新对话里继续：阶段 1–3 已经做完并确认。请按已批准的计划制作阶段 4 / 共 6。');
  });
});
