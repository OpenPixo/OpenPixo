import { describe, expect, it } from 'vitest';
import { finishedGameStage, firstGameStageLabel, freshLookStage, isFreshLookKickoff, kickoffStage, nextGameStage, nextStageAnswer, offersNextStage, parseGameStageLabel, renderFreshLookKickoff, renderNextStageKickoff } from '../src/api/game-stage.js';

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

  it('reads a label and a completion line that stand beside a marker of the app', () => {
    const marker = '<pixo-done key="687cc6f07b22742e"/>', label = { stage: 1, total: 4, locale: 'en' };
    expect(parseGameStageLabel(`${marker}Stage 1 of 4: Jump\n\nHalf way.`)).toEqual(label);
    expect(parseGameStageLabel(`${marker}\n\n**Stage 1 of 4: Jump**`)).toEqual(label);
    expect(finishedGameStage(`${marker}Stage 1 of 4: Jump\n\nDone.\n\nStage complete.`)).toEqual(label);
    expect(finishedGameStage(`Stage 1 of 4: Jump\n\nStage complete.\n\n<pixo-next value="Go on"/>\n`)).toEqual(label);
    expect(finishedGameStage(`Stage 1 of 4: Jump\n\n${marker}Stage complete.\n<question-form id="n">{}</question-form>`)).toEqual(label);
  });

  it('takes the completion line in bold or without its full stop, and nothing else for it', () => {
    for (const line of ['**Stage complete.**', 'Stage complete', '**Stage complete**.', '*Stage complete.*', 'stage complete.  ']) {
      expect(finishedGameStage(`Stage 1 of 4: Jump\n\n${line}`), line).toEqual({ stage: 1, total: 4, locale: 'en' });
    }
    for (const line of ['阶段完成', '**阶段完成。**', '**阶段完成**。']) expect(finishedGameStage(`阶段 1 / 共 4：跳\n\n${line}`), line).toEqual({ stage: 1, total: 4, locale: 'zh-CN' });
    for (const line of ['Stage complete?', 'Stage completed.', 'Is this stage complete.', 'Stage complete. Try it.', '- Stage complete.', '还不能算阶段完成。', '阶段完成一半。']) {
      expect(finishedGameStage(`Stage 1 of 4: Jump\n\n${line}`), line).toBeNull();
    }
  });

  it('finds the first label below notes on the work, for a turn that did not finish', () => {
    expect(firstGameStageLabel('正在等待 `map.png` 生成完成。\n阶段 2 / 共 6：地图\n还差两张图。')).toEqual({ stage: 2, total: 6, locale: 'zh-CN' });
    expect(firstGameStageLabel('Waiting for Stage 2 of 6: Rooms.\nStill waiting.')).toBeNull();
    expect(firstGameStageLabel(null)).toBeNull();
  });

  it('knows which stage a new conversation was opened for', () => {
    for (const locale of ['en', 'zh-CN'] as const) for (const stage of [1, 2, 4]) for (const total of [4, 12]) {
      const message = renderNextStageKickoff({ stage, total, locale });
      expect(kickoffStage(message, total)).toBe(stage);
      expect(kickoffStage(`${message}\nMore rain, please.`, total)).toBe(stage);
      expect(kickoffStage(message, total + 1)).toBeNull();
    }
    expect(kickoffStage('Build stage 2 of 4', 4)).toBeNull();
    expect(kickoffStage(undefined, 4)).toBeNull();
  });

  it('names the next stage, or none after the last', () => {
    expect(nextGameStage(null, 'zh-CN')).toEqual({ stage: 1, total: null, locale: 'zh-CN' });
    expect(nextGameStage({ stage: 2, total: 4, locale: 'en' }, 'zh-CN')).toEqual({ stage: 3, total: 4, locale: 'en' });
    expect(nextGameStage({ stage: 4, total: 4, locale: 'en' }, 'en')).toBeNull();
    expect(renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' })).toBe('Continuing in this new conversation: Stage 1 is built and confirmed. Build stage 2 of 3 of the approved plan.');
    expect(renderNextStageKickoff({ stage: 4, total: 6, locale: 'zh-CN' })).toBe('在这个新对话里继续：阶段 1–3 已经做完并确认。请按已批准的计划制作阶段 4 / 共 6。');
  });

  it('asks a fresh agent for what a built stage lost beside its pictures, not for a copy of them', () => {
    const en = renderFreshLookKickoff({ stage: 1, total: 3, locale: 'en' }), zh = renderFreshLookKickoff({ stage: 2, total: 2, locale: 'zh-CN' });
    expect(en).toMatch(/^Continuing in this new conversation: Stage 1 of 3 is built[^\n]+What did the game lose[^\n]+Keep what plays or reads better than the picture, and what the plan changed on purpose/u);
    expect(zh).toMatch(/^在这个新对话里继续：阶段 2 \/ 共 2 已经做好[^\n]+丢了什么[^\n]+都保留/u);
    // How a round plays is on the same table: a round that wins itself was put off as polish (2026-12-31).
    expect(en).toMatch(/^[^\n]+`pixo game playtest --fast`[^\n]+Repair it now, not in a later stage[^\n]+tell me at the end what plays differently/u);
    expect(zh).toMatch(/^[^\n]+`pixo game playtest --fast`[^\n]+现在就修，不要留到后面的阶段[^\n]+玩起来哪里不一样/u);
    // The plan's promise is the measure, so a game about resting is not given a danger nobody asked for.
    expect(en).toMatch(/feeling the plan promises, up to its last moment\?[^\n]+as big a loss as a broken screen[^\n]+where it promises calm, it stays calm/u);
    expect(zh).toMatch(/计划答应的感觉吗？[^\n]+和画面坏了一样严重[^\n]+计划要轻松的，就一直轻松/u);
    // Conversations opened with an earlier wording are still about that stage.
    expect(kickoffStage('Continuing in this new conversation: Stage 2 of 3 is built and can be played. Now look at it with fresh eyes. Play up to every screen.', 3)).toBe(2);
    // The turn it starts works on that stage, whatever its reply calls it.
    expect([kickoffStage(en, 3), kickoffStage(`${zh}\n\n慢慢来。`, 2), kickoffStage(renderNextStageKickoff({ stage: 3, total: 3, locale: 'en' }), 3), kickoffStage('Build it', 3)]).toEqual([1, 2, 3, null]);
    expect([en, `${zh}\n\n慢慢来。`, renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' }), 'Now look at it with fresh eyes'].map(isFreshLookKickoff)).toEqual([true, true, false, false]);
    expect([en, zh, renderFreshLookKickoff({ stage: 1, total: null, locale: 'en' }), renderNextStageKickoff({ stage: 2, total: 3, locale: 'en' })].map(freshLookStage))
      .toEqual([{ stage: 1, total: 3 }, { stage: 2, total: 2 }, { stage: 1, total: null }, null]);
  });
});

describe('nextStageAnswer', () => {
  const next = { stage: 3, total: 6, locale: 'zh-CN' as const };
  const form = (label: string, value = 'proceed') => ({ questions: [
    { id: 'q', label: '接下来？', type: 'radio' as const, options: [{ value, label }, { value: 'tweak', label: '阶段 2 还有细节想先调整' }] },
    { id: 'more', label: '还想改什么（可选）', type: 'text' as const },
  ] });

  it('takes the option the agent marked, whatever its words are', () => {
    expect(nextStageAnswer(form('好，去森林', 'next-stage'), { q: 'next-stage' }, next)).toEqual({ note: '' });
    expect(nextStageAnswer(form('好，去森林', 'next-stage'), { q: 'tweak' }, next)).toBeNull();
  });

  // The labels of two real builds, whose agents gave these options values of their own.
  it.each(['继续进入阶段 3：另三猎魔人与建角', '继续做阶段 3（推荐）', 'Continue with stage 3: the forest', 'Go on to the next stage', '进入下一阶段'])('knows "%s" by its words', (label) => {
    expect(nextStageAnswer(form(label), { q: 'proceed' }, next)).toEqual({ note: '' });
  });

  it.each(['继续调整阶段 2', '继续完善阶段 2，再做阶段 3', '先调整阶段 3 的计划', 'Continue polishing', '跳过阶段 3'])('leaves "%s" in the conversation of the stage', (label) => {
    expect(nextStageAnswer(form(label), { q: 'proceed' }, next)).toBeNull();
  });

  it('takes along what the user wrote beside the choice, and stays for words of their own', () => {
    expect(nextStageAnswer(form('继续做阶段 3'), { q: 'proceed', more: '走路再快一点' }, next)).toEqual({ note: '还想改什么（可选） 走路再快一点' });
    expect(nextStageAnswer(form('继续做阶段 3'), { q: '先把商店修好', more: '' }, next)).toBeNull();
    expect(nextStageAnswer(form('继续做阶段 3'), {}, next)).toBeNull();
  });

  it('knows an answer that goes on to some stage before the plan says which one is next', () => {
    for (const label of ['继续做阶段 3', '继续做阶段 5', 'Go on to the next stage']) expect(nextStageAnswer(form(label), { q: 'proceed' }, null)).toEqual({ note: '' });
    expect(nextStageAnswer(form('好，去森林', 'next-stage'), { q: 'next-stage' }, null)).toEqual({ note: '' });
    expect(nextStageAnswer(form('继续做阶段 3'), { q: 'tweak' }, null)).toBeNull();
  });

  it('knows a question that has such a choice from one that has none', () => {
    expect(offersNextStage(form('继续做阶段 3'), next)).toBe(true);
    expect(offersNextStage(form('好，去森林', 'next-stage'), null)).toBe(true);
    expect(offersNextStage(form('继续做阶段 5'), next)).toBe(false);
    expect(offersNextStage(form('继续做阶段 5'), null)).toBe(true);
    expect(offersNextStage({ questions: [{ id: 'q', label: '手感怎么样？', type: 'text' }] }, null)).toBe(false);
  });
});
