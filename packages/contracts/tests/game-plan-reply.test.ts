import { describe, expect, it } from 'vitest';
import { gamePlanProposalCheck } from '../src/api/game-plan.js';
import { gamePlanDocument, gamePlanForReader, readGamePlanFile, renderGamePlanFile } from '../src/api/game-plan-file.js';

const check = (content: string) => gamePlanProposalCheck({ id: 'msg', role: 'assistant', runStatus: 'succeeded', content });

/** The stages of a reply that can be approved, as the check counts them and as the plan file gets them. */
function stagesOf(content: string): string[] {
  expect(check(content).problems).toEqual([]);
  const document = gamePlanDocument(content);
  expect(document?.stages).toHaveLength(check(content).proposal!.stageCount);
  // The file made of it says the same when it is read back.
  expect(readGamePlanFile(renderGamePlanFile(document!), document!, () => 's90').document).toEqual(document);
  return document!.stages.map(stage => stage.title);
}

// Shortened from real plans (Antigravity, 2026-12-25).
const GULL = `<pixo-done key="089e8bd17817f38f"/>Step 4 of 5: Plan

**Gull Post** is a cozy 3D delivery game.

Stage 1: Style & Harbor Slice

Fly from the dock to the lighthouse.

Pictures: 9

Stage 2: Meadow Cliffs & Race

A race through wind rings.

Pictures: 7

## The finished game
- **Title screen** (Stage 5): illustrated diorama logo.

## Art

- **Style & screen layouts (8):** 3 Stage 1 style samples (new).

Ready for approval.`;
const PLAN = 'Step 4 of 5: Plan\n\nA lantern game.\n\nStage 1: Dive once\n\nThe sea.\n\nStage 2: Shells\n\nThe shop.\n\nReady for approval.';

describe('finding the plan in a reply', () => {
  it('reads a label that stands behind a marker of the app', () => {
    expect(stagesOf(GULL)).toEqual(['Style & Harbor Slice', 'Meadow Cliffs & Race']);
    expect(gamePlanDocument(GULL)!.about).toBe('**Gull Post** is a cozy 3D delivery game.');
  });

  it('reads a plan that follows a note on the work, or a first try at it', () => {
    for (const before of ['I will check the reference pictures first.\n\n', '我先看一下参考图。\n<pixo-done key="531cc5c0afcd64e8"/>\n', 'Step 4 of 5: Plan\n\nStage 1: Dive\n\nLet me check the starter.\n\n']) {
      expect(stagesOf(before + PLAN)).toEqual(['Dive once', 'Shells']);
      expect(gamePlanDocument(before + PLAN)!.about).toBe('A lantern game.');
    }
  });

  it('is not cut off by the label written once more at the end', () => {
    const content = '第 4 步 / 共 5 步：计划\n\n阶段 1：先能划一趟船\n\n河面和船。\n\n阶段 2：灯会说话\n\n第 4 步 / 共 5 步：等你批准\n\n等待批准。';
    expect(stagesOf(content)).toEqual(['先能划一趟船', '灯会说话']);
    expect(gamePlanDocument(content)!.stages[1]!.body).toBe('');
  });

  it('keeps a list of art per stage after the stages out of the count', () => {
    for (const [art, line] of [['## Art', '- Stage 1: 5 pictures\n- Stage 2: 3 pictures'], ['## Art', 'Stage 1: 5 pictures\n\nStage 2: 3 pictures'],
      ['**Art in all**', 'Stage 1: 5 pictures\nStage 2: 3 pictures'], ['## 美术', '- 阶段 1：5 张\n- 阶段 2：3 张'], ['### Art', '- Stage 2: 3 pictures']]) {
      const content = PLAN.replace('\n\nReady', `\n\n${art}\n\n${line}\n\nReady`);
      expect(stagesOf(content), line).toEqual(['Dive once', 'Shells']);
      expect(renderGamePlanFile(gamePlanDocument(content)!)).toContain(line);
    }
  });

  it('takes the stages written out, not the overview above them', () => {
    const list = PLAN.replace('A lantern game.', 'A lantern game.\n\n- Stage 1: Dive once\n- Stage 2: Shells');
    expect(stagesOf(list)).toEqual(['Dive once', 'Shells']);
    expect(gamePlanDocument(list)!.stages[0]!.body).toBe('The sea.');
    const plain = PLAN.replace('A lantern game.\n', 'A lantern game.\n\nStage 1: Dive once\nStage 2: Shells\n\n## The stages\n');
    expect(stagesOf(plain)).toEqual(['Dive once', 'Shells']);
    expect(gamePlanDocument(plain)!.stages[0]!.body).toBe('The sea.');
    // Often in other words. Stages with a line each stay the stages when only a list of art follows them.
    const reworded = plain.replace('Stage 1: Dive once\nStage 2: Shells\n', 'Stage 1: The sea\nStage 2: The shop on the beach\n');
    expect(stagesOf(reworded)).toEqual(['Dive once', 'Shells']);
    expect(gamePlanDocument(reworded)!.stages[1]!.body).toBe('The shop.');
    expect(stagesOf('Step 4 of 5: Plan\n\nStage 1: Dive once\nStage 2: Shells\n\n## Art\n\nStage 1: 5 pictures\nThe diver.\n\nStage 2: 3 pictures\nThe shop.\n\nReady for approval.')).toEqual(['Dive once', 'Shells']);
  });

  it('does not lose a stage to a slip in the numbers', () => {
    for (const slip of ['Stage 1: Shells', '### Shells\n\nStage 1: Shells', 'Stage 2: Shells\n\n### The end\n\nStage 2: Home',
      'Stage 2: Shells\n\n## Act two\n\nStage 1: Whale\n\nStage 2: Storm\n\nStage 3: Home']) {
      expect(check(PLAN.replace('Stage 2: Shells', slip)).problems, slip).toEqual([{ code: 'stage-numbers' }]);
    }
    // A list mark on one stage only does not make it less of a stage.
    expect(stagesOf(PLAN.replace('Stage 2', '- Stage 2'))).toEqual(['Dive once', 'Shells']);
  });

  it('reads stages written as a numbered list', () => {
    expect(stagesOf(PLAN.replace('Stage 1: Dive once', '1. **Stage 1: Dive once**').replace('Stage 2: Shells', '2. **Stage 2: Shells**'))).toEqual(['Dive once', 'Shells']);
  });

  // The prompt has the agent point at the button at step 4, so an answer often ends with it.
  it('gives no reasons for an answer about one stage, or for a table about the stages', () => {
    for (const answer of ['**Stage 2: The shop** is where the shells go.', '- Stage 2: The shop is where the shells go.', 'Stage 1: The dive. You sink with one lantern.',
      '| Stage | What |\n|---|---|\n| Stage 2 | The shop |']) for (const end of ['Shall I change it?', 'If the plan is right, press **Approve plan and start building** above the message box.']) {
      expect(check(`Step 4 of 5: Plan\n\n${answer}\n\n${end}`), answer).toEqual({ proposal: null, problems: [] });
    }
    expect(check('Step 4 of 5: Plan\n\n| Stage | Pictures |\n|---|---|\n| 1 | 5 |\n| 2 | 3 |\n\nThat makes 8.')).toEqual({ proposal: null, problems: [] });
  });

  it('does not take the levels or the phases of a boss in a table for more stages of the plan', () => {
    for (const table of ['| Level | Theme |\n|---|---|\n| Stage 1 | reef |\n| Stage 2 | cave |\n| Stage 3 | wreck |', '| 阶段 | 招式 |\n|---|---|\n| 阶段 1 | 冲撞 |\n| 阶段 3 | 狂暴 |']) {
      expect(stagesOf(PLAN.replace('\n\nReady', `\n\n## The whale\n\n${table}\n\nReady`)), table).toEqual(['Dive once', 'Shells']);
    }
  });

  it('takes the target picture from the plan, not once more from a first try above it', () => {
    const target = 'Gameplay target: concept/style-1.png', plan = PLAN.replace('A lantern game.', `A lantern game.\n\n${target}`);
    expect(check(`Step 4 of 5: Plan\n\n${target}\n\nStage 1: Dive\n\nLet me check the starter.\n\n${plan}`).proposal).toMatchObject({ stageCount: 2, visualTarget: 'concept/style-1.png' });
    expect(check(`${target}\n\n${PLAN}`).proposal).toMatchObject({ visualTarget: 'concept/style-1.png' });
    expect(check(plan.replace(target, `${target}\n${target}`)).problems).toEqual([{ code: 'visual-target', reason: 'several' }]);
  });

  it('leaves out the follow-ups an earlier version kept behind the plan', () => {
    expect(stagesOf(`${PLAN}\n<pixo-next key="687cc6f07b22742e">\nMake it shorter\nAdd a shop\n</pixo-next>`)).toEqual(['Dive once', 'Shells']);
    expect(stagesOf(`${PLAN}\n<pixo-next key="687cc6f07b22742e" value="Make it shorter"/>\n`)).toEqual(['Dive once', 'Shells']);
  });

  // Shortened from three real plans that ended with the approve button and showed the user nothing.
  it('says why a plan in another form cannot be approved', () => {
    const codes = (content: string) => check(content).problems.map(problem => problem.code);
    const button = 'Press **"Approve plan and start building"** above the message box.';
    expect(check(`Step 4 of 5: Plan\n\n### Build Stages\n\n1. **Stage 1 — Core Loop**\n   - **What you can try:** a run\n\n2. **Stage 2 — Bosses**\n\n${button}`).problems)
      .toEqual([{ code: 'ending' }, { code: 'stage-line', line: 'Stage 1 — Core Loop' }]);
    expect(codes('第 4 步 / 共 5 步：计划\n\n1. **阶段 1：双桥战场**\n   - 可试玩\n2. **阶段 2：全部建筑**\n\n请点击「批准计划，开始制作」。')).toEqual(['ending']);
    expect(codes('第 4 步 / 共 5 步：计划\n\n| 阶段 | 完成后能试玩什么 |\n|---|---|\n| **1．核心循环** | 野蛮人 |\n| **2．正式换装** | 武器 |\n\n请点击「批准计划，开始制作」。')).toEqual(['ending', 'stages']);
    expect(check('Step 4 of 5: Plan\n\n| Stage 1 | Dive |\n| Stage 2 | Shop |\n\nReady for approval.').problems).toEqual([{ code: 'stage-line', line: 'Stage 1' }]);
  });
});

// Since 2026-12-30 a plan opens with the name of the game, and what only its builder needs stands below.
const TIDE = `You want a quiet game about one lake, so I kept it to one lake.

**Game plan: Still Water**

You row out and fish until dark.

Stage 1: One evening

Cast, wait, pull.

Pictures: 6
Screen target: The lake = concept/lake.png

Stage 2: The shop

Sell the catch.

Pictures: 4

## How long it takes

About two hours of work. Press "Approve plan and start building" above the message box.

## Notes for the builder

Engine: Phaser
Gameplay target: concept/lake.png

### The whole game
- The lake: 3 screens wide, 1 high. Stage 1
- The shop: 1 screen. Stage 2

### Stage 1
- The rower: idle and row.

Ready for approval.`;
const LANTERN = '定下来了：一条河，一个晚上。\n\n游戏计划：河灯\n\n划船放灯。\n\n阶段 1：放第一盏灯\n\n先出 3 张画风样图供你挑选。\n\n图片：7\n\n阶段 2：灯会\n\n整条河都亮了。\n\n## 制作备注\n\n引擎：Phaser\n\n### 整个游戏\n- 河面：宽 3 屏，高 1 屏。阶段 1\n\n等待批准。';

describe('a plan with a part for its builder', () => {
  it('can be approved without a step number, in both languages', () => {
    expect(stagesOf(TIDE)).toEqual(['One evening', 'The shop']);
    expect(check(TIDE).proposal).toMatchObject({ stageCount: 2, visualTarget: 'concept/lake.png' });
    expect(stagesOf(LANTERN)).toEqual(['放第一盏灯', '灯会']);
  });

  it('keeps the name on top of the plan file, and the notes out of the last stage', () => {
    const plan = gamePlanDocument(TIDE)!;
    expect(plan.about).toBe('# Still Water\n\nYou row out and fish until dark.');
    expect(plan.stages[1]!.body).toBe('Sell the catch.\n\nPictures: 4');
    expect(plan.rest).toMatch(/^## How long it takes\n[\s\S]*\n## Notes for the builder\n\nEngine: Phaser[\s\S]*### Stage 1\n- The rower: idle and row\.$/u);
    expect(gamePlanDocument(LANTERN)!.about).toContain('# 河灯');
    expect(gamePlanDocument(LANTERN)!.rest).toMatch(/^## 制作备注/u);
  });

  it('gives the reader their part, with the notes and the lines for the app apart', () => {
    const shown = gamePlanForReader(TIDE)!;
    expect(shown.plan).toContain('Stage 2: The shop');
    expect(shown.plan).toContain('Pictures: 6');
    expect(shown.plan).toContain('Press "Approve plan and start building"');
    expect(shown.plan).not.toMatch(/Engine:|Screen target|Notes for the builder/);
    expect(shown.notes).toMatch(/^Engine: Phaser/);
    expect(shown.notes).not.toContain('Ready for approval.');
    expect(shown.ending).toBe('Ready for approval.');
    expect(gamePlanForReader(LANTERN)).toMatchObject({ ending: '等待批准。' });
    // While it is still being written the last line is missing, and the notes stay folded away.
    expect(gamePlanForReader(TIDE.slice(0, TIDE.indexOf('### The whole game')))).toMatchObject({ ending: '' });
  });

  it('hides no stage: a plan that has one only below the notes is shown and counted whole', () => {
    const moved = TIDE.replace('### Stage 1\n', 'Stage 3: The festival\n');
    expect(gamePlanForReader(moved)).toBeNull();
    expect(stagesOf(moved)).toEqual(['One evening', 'The shop', 'The festival']);
  });

  it('leaves plans made up to 1.1.4 as they were', () => {
    for (const old of [GULL, PLAN]) expect(gamePlanForReader(old)).toBeNull();
    // Such a plan can have a line that begins like the new one. Its label still says where it starts.
    const named = PLAN.replace('A lantern game.', 'Game plan: a lantern game.');
    expect(stagesOf(named)).toEqual(['Dive once', 'Shells']);
    expect(gamePlanDocument(named)!.about).toBe('Game plan: a lantern game.');
  });
});
