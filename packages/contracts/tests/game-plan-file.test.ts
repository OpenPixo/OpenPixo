import { describe, expect, it } from 'vitest';
import {
  compareGamePlans,
  gamePlanChangeNeedsApproval,
  gamePlanDocument,
  gameStagePictures,
  gameStageScreens,
  gameStageIsNoted,
  gameStageScreenLacks,
  gameStageTextWithoutScreens,
  readGamePlanFile,
  renderGamePlanFile,
  renderGamePlanText,
  type GamePlanDocument,
  GAME_PLAN_FILE_MAX_CHARS,
} from '../src/api/game-plan-file.js';

const ENGLISH = `I checked the starter first.
Step 4 of 5: Plan

# Lantern Diver

A calm diving game. You sink with one lantern and come back before it dies.

## One minute of play

You drop off the boat and the light shrinks.

## Build stages

Stage 1: Dive once and come back

Build the sea, the diver and the lantern.

**You can try:** one dive.

Pictures: 6

Stage 2: Things worth diving for

Shells, a wreck and the shop screen.

### Shop screen

Four items over the dimmed boat.

Pictures: 9

Stage 3: Finish the game

Title, pause and endings.

## Art

| Art | Images |
|---|---:|
| Diver | 4 |

Press "Approve plan and start building" above the message box, or reply with changes.

Ready for approval.`;

const CHINESE = `第 4 步 / 共 5 步：计划

**《纸灯渡口》**：你是渡口的摆渡人，天亮前把所有纸灯送过河。

三、制作阶段

- **阶段 1 / 共 3：先能划一趟船**
  做出河面、船和一盏灯。
  图片：5
- **阶段 2 / 共 3：灯会说话**
  每盏灯有自己的要求。
- **阶段 3 / 共 3：天亮之前**
  标题、暂停、结局。

---

成品包含：标题画面、操作提示。

等待批准。`;

const ids = (from = 90) => () => `s${from += 1}`;
const read = (text: string, base: GamePlanDocument) => {
  const result = readGamePlanFile(text, base, ids());
  if (!result.document) throw new Error(result.problem);
  return result.document;
};
const plan = (text = ENGLISH) => gamePlanDocument(text)!;

describe('gamePlanDocument', () => {
  it('takes an approved plan apart into the game, its stages and the rest', () => {
    const document = plan();
    expect(document.locale).toBe('en');
    expect(document.about).toMatch(/^# Lantern Diver/u);
    expect(document.about).not.toMatch(/Step 4|checked the starter|Build stages/u);
    expect(document.stages.map(stage => [stage.id, stage.title])).toEqual([
      ['s1', 'Dive once and come back'], ['s2', 'Things worth diving for'], ['s3', 'Finish the game'],
    ]);
    expect(document.stages[1]!.body).toContain('### Shop screen');
    expect(document.stages[2]!.body).toBe('Title, pause and endings.');
    expect(document.rest).toMatch(/^## Art/u);
    expect(document.rest).not.toMatch(/Approve plan|Ready for approval/u);
  });

  it('reads stages written as a list in Chinese', () => {
    const document = plan(CHINESE);
    expect(document.locale).toBe('zh-CN');
    expect(document.stages.map(stage => stage.title)).toEqual(['先能划一趟船', '灯会说话', '天亮之前']);
    expect(document.about).toContain('三、制作阶段');
    expect(document.rest).toBe('成品包含：标题画面、操作提示。');
  });

  it.each([['- Built: a raft of driftwood', '- To build: a raft of driftwood'], ['As built: a raft', 'To build: a raft'], ['- 做出来：一间屋子，一口钟', '- 要做出来：一间屋子，一口钟'], ['**做出来的样子**：一间屋子', '**要做出来的样子**：一间屋子']])(
    'words %j so that it cannot be read as the note on how the stage came out', (approved, kept) => {
      const document = plan(ENGLISH.replace('**You can try:**', `${approved}\n\n**You can try:**`));
      expect(document.stages[0]!.body).toContain(kept);
      const after = read(renderGamePlanFile(document), document);
      expect(after).toEqual(document);
      expect(gameStagePictures(after.stages[0]!)).toBe(6);
    });

  it.each([
    ['**Stage 1:** First tree', 'First tree'], ['**Stage 1: First tree** - you walk', 'First tree - you walk'], ['Stage 1: __First__ tree', 'First tree'],
    ['**阶段 1：最小可玩版**：第一颗树', '最小可玩版：第一颗树'], ['**Stage 1:** The **first** tree', 'The first tree'], ['Stage 1: my__tree', 'my__tree'],
  ])('leaves no marks of bold type in the title of %j', (line, title) => {
    const document = plan(ENGLISH.replace('Stage 1: Dive once and come back', line));
    expect(document.stages[0]!.title).toBe(title);
    expect(read(renderGamePlanFile(document), document)).toEqual(document);
  });

  // The stage lines of a real plan (2026-12-20) held 158 to 228 characters each, with nothing below them.
  it.each([
    ['搭建单屏核心茶局切片（第一夜「绯弥倒茶」）。先按 1920×1080 装配无界面茶厅雨夜背景、矮桌、甲/乙/丙三杯茶与分层绯弥立绘；再套上原比例 HUD 面板并做通悬停观察破绽。需要美术：12 张', '搭建单屏核心茶局切片（第一夜「绯弥倒茶」）', /^先按 1920×1080[^\n]*12 张$/u],
    ['Walk, jump and sell. The shop opens at night, the first guests come in and the garden grows back.', 'Walk, jump and sell', /^The shop opens .* grows back\.$/u],
    ['First tree - you walk around the whole forest, climb the first tree and pick fruit until the night falls', 'First tree', /^you walk around/u],
    ['Dr. Owl opens his night shop. The first guests come in for tea and lamps, and the garden behind it grows', 'Dr. Owl opens his night shop', /^The first guests come in/u],
    ['Koi pond (three fish, one net) with the first shop, the first two guests and a small garden behind it', 'Koi pond', /^\(three fish, one net\) with/u],
    ['第一棵树：玩家在森林里走动、爬树、摘果子，天黑以前回到家里，把果子放进篮子，再到集市上卖给三位各有要求的客人，换来第一盏灯和一件雨衣', '第一棵树', /^玩家在森林里/u],
    ['Built around the pond: a house. Built: the first shop, the first two guests and a small garden behind it', 'Built around the pond: a house', /^To build: the first shop/u],
  ])('takes a short name for a stage out of the long line %j', (line, title, body) => {
    const document = plan(ENGLISH.replace('Stage 1: Dive once and come back', `Stage 1: ${line}`));
    expect(document.stages[0]!.title).toBe(title);
    expect(document.stages[0]!.body).toMatch(new RegExp(body.source.replace(/\$$/u, ''), 'u'));
    expect(document.stages[0]!.body).toContain('\n\nBuild the sea, the diver and the lantern.');
    expect(read(renderGamePlanFile(document), document)).toEqual(document);
  });

  it('keeps a title of an ordinary length whole', () => {
    for (const title of ['在整阵画面亲手完成第一次交换与合兵，检查真实游戏画面与目标图的还原程度。', 'Koi! Pot & Scoring', 'Charm Shop & 4-Night Slice (first try)', '全 7 建筑 × 全 6 兵种、升级拆迁与克制体系：第一版']) {
      expect(plan(ENGLISH.replace('Dive once and come back', title)).stages[0]!.title).toBe(title);
    }
  });

  it('leaves a plan without numbered stages alone', () => {
    expect(gamePlanDocument('We will build a small platformer.')).toBeNull();
    expect(gamePlanDocument('Stage 1: Move\n\nStage 3: Finish')).toBeNull();
    expect(gamePlanDocument(null)).toBeNull();
  });

  it('counts the pictures a stage names', () => {
    expect(plan().stages.map(gameStagePictures)).toEqual([6, 9, null]);
  });

  it('reads the screens a stage has a picture for, however the line is written', () => {
    const body = ['Try the map.', 'Screen target: World map = concept/screen-map.png', '- **Screen target:** Level select -> `concept/refs/ref-03.jpg`', '界面目标：过关 = [图](references/弹弓小巫师/06.jpg)。',
      '界面目标：图鉴：concept/refs/ref 11.jpg', 'Screen target: World map = concept/screen-map.png', 'Screen target: Shop', 'Screen target: Bag = ../outside.png', 'Gameplay target: concept/hero.png', 'The screen target: none'].join('\n');
    expect(gameStageScreens({ body })).toEqual([
      { name: 'World map', target: 'concept/screen-map.png' }, { name: 'Level select', target: 'concept/refs/ref-03.jpg' },
      { name: '过关', target: 'references/弹弓小巫师/06.jpg' }, { name: '图鉴', target: 'concept/refs/ref 11.jpg' },
    ]);
  });

  it('takes only those lines out of the text shown beside the pictures', () => {
    const text = 'Try the map.\n\nScreen target: World map = concept/screen-map.png\n界面目标：图鉴 = concept/refs/ref-11.jpg\nScreen target: Shop\n\nPictures: 4';
    expect(gameStageTextWithoutScreens(text)).toBe('Try the map.\n\nScreen target: Shop\n\nPictures: 4');
  });

  // 堕天, 2026-12-29: the town lacked its wall, gate and carts, and the plan said "details simplified".
  describe('what a screen still lacks beside its picture', () => {
    const body = '界面目标：圣辉城 = references/town.png\n界面目标：商会购买 = references/shop.png\n界面目标：商会出售 = references/shop-sell.png';
    const lacks = (built: string, screens = body) => gameStageScreenLacks({ body: screens, built }).map(screen => screen.lacks);

    it.each([
      ['a line each', '城里能走。\n还缺：圣辉城 = 城墙、木门、推车\n还缺：商会购买 = 没有\n- **还缺：** 商会出售 → 右侧分类栏'],
      ['one line', '城里能走。\n还缺：圣辉城 = 城墙、木门、推车；商会购买 = 没有；商会出售 = 右侧分类栏'],
      ['a list', '城里能走。\n\n还缺：\n\n- 圣辉城：城墙、木门、推车\n- 商会购买：没有\n- 商会出售：右侧分类栏'],
      ['a path and a short name', 'Still missing: references/town.png = 城墙、木门、推车\nStill missing: 商会购买 = nothing.\nStill missing: 出售 = 右侧分类栏'],
    ])('reads it from %s', (_name, built) => {
      expect(lacks(built)).toEqual(['城墙、木门、推车', '', '右侧分类栏']);
      expect(gameStageIsNoted({ body, built })).toBe(true);
    });

    it('takes no line for a screen it does not name', () => {
      expect(lacks('还缺：没有')).toEqual([null, null, null]);
      expect(lacks('还缺：商会购买 = 灯')).toEqual([null, '灯', null]);
      expect(gameStageIsNoted({ body, built: '城镇细节简化。\n还缺：商会购买 = 灯' })).toBe(false);
      // With one screen there is nothing to mix up.
      expect(lacks('还缺：没有', '界面目标：圣辉城 = references/town.png')).toEqual(['']);
    });

    it('goes by the last line about a screen', () => {
      expect(lacks('还缺：圣辉城 = 城墙\n还缺：圣辉城 = 没有')[0]).toBe('');
      expect(lacks('还缺：圣辉城 = 城墙\n还缺：圣辉城战斗 = 没有')[0]).toBe('城墙');
      // The agent writes the biggest gap first, whatever the order of the plan.
      expect(gameStageScreenLacks({ body, built: '还缺：商会出售 = 右侧分类栏\n还缺：商会购买 = 没有\n还缺：圣辉城 = 城墙' }).map(screen => screen.gap)).toEqual([3, undefined, 1]);
    });

    it('asks nothing of a stage without pictures to match', () => {
      expect(gameStageIsNoted({ body: 'Move.', built: 'As planned.' })).toBe(true);
      expect(gameStageIsNoted({ body: 'Move.' })).toBe(false);
    });

    it('leaves out of the shown text only what stands beside a picture', () => {
      const screens = gameStageScreens({ body });
      expect(gameStageTextWithoutScreens('城里能走。\n还缺：圣辉城 = 城墙\n还缺：配乐 = 夜晚的曲子', screens)).toBe('城里能走。\n还缺：配乐 = 夜晚的曲子');
      expect(gameStageTextWithoutScreens('城里能走。\n\n还缺：\n- 圣辉城：城墙', screens)).toBe('城里能走。');
    });
  });

  it('keeps an amount that is no plain number out of the count', () => {
    expect(gameStagePictures({ body: '**图片**：约 12 张' })).toBeNull();
    expect(gameStagePictures({ body: '- **图片：** 12 张' })).toBe(12);
  });
});

describe('the plan file', () => {
  it.each([['English', ENGLISH], ['Chinese', CHINESE]])('reads back exactly what was written (%s)', (_name, source) => {
    const document = plan(source);
    document.stages[0]!.built = 'The lantern is a torch.\n\nThe boat is smaller.';
    const text = renderGamePlanFile(document, {
      intro: ['This is the plan.'], stages: { s1: ['finished'], s2: ['being built'] }, changes: ['Changed stage "x" (built). The user said: "Stage 9: more"'],
    });
    expect(read(text, document)).toEqual(document);
    expect(read(text.replace(/\n/gu, '\r\n'), document)).toEqual(document);
    expect(compareGamePlans(document, read(text, document))).toEqual([]);
  });

  it('keeps a fenced block whole, whatever it looks like', () => {
    const document = plan();
    document.stages[0]!.body = 'Data:\n\n```\n# not a heading\n---\nStage 7: not a stage\n```\n\nAfter it.';
    expect(read(renderGamePlanFile(document), document)).toEqual(document);
  });

  it('gives a prompt the text without ids or notes', () => {
    const text = renderGamePlanText(plan());
    expect(text).toContain('## Stage 2: Things worth diving for\n');
    expect(text).not.toMatch(/<!--|> OpenPixo/u);
  });

  it('reads the note on how a stage came out', () => {
    const document = plan();
    const text = renderGamePlanFile(document).replace('Pictures: 6\n', 'Pictures: 6\n\n**Built:** One dive works.\n- The lantern lasts 40 seconds, not 60.\n');
    const after = read(text, document);
    expect(after.stages[0]!.built).toBe('One dive works.\n- The lantern lasts 40 seconds, not 60.');
    expect(after.stages[0]!.body).toBe(document.stages[0]!.body);
    expect(compareGamePlans(document, after)).toEqual([]);
  });

  it('takes what a screen still lacks into the note, also from beside its picture', () => {
    const document = plan();
    document.stages[0]!.body += '\n\nScreen target: Reef = concept/reef.png';
    const text = renderGamePlanFile(document).replace('concept/reef.png\n', 'concept/reef.png\nStill missing: Reef = the wreck, two eels\n\nBuilt: One dive works.\n');
    const after = read(text, document);
    expect(after.stages[0]).toMatchObject({ body: document.stages[0]!.body, built: 'One dive works.\n\nStill missing: Reef = the wreck, two eels' });
    // It is how the stage came out, and no change of the plan.
    expect(compareGamePlans(document, after)).toEqual([]);
    expect(read(renderGamePlanFile(after), after)).toEqual(after);
  });

  it.each(['Built (2026-12-25): A raft', 'Built — A raft', '**Built.** A raft', '### Built\n\nA raft', 'Built\nA raft', '**Built (2026-12-25):** A raft', '> Built: A raft', '***Built:*** A raft', '1. Built: A raft', '`Built:` A raft',
    '做出来了：A raft', '实际做出来：A raft', '实际做出来的样子：A raft', '**做出来了**：A raft'])('reads that note written as %j', note => {
    const base = plan();
    const after = read(renderGamePlanFile(base).replace('Pictures: 6', `Pictures: 6\n\n${note}`), base);
    expect(after.stages[0]!.built).toBe('A raft');
    expect(compareGamePlans(base, after)).toEqual([]);
  });

  it('does not take the plan\'s own words for that note', () => {
    for (const line of ['Built-in tutorial for the first dive.', 'Built from driftwood.', '做出来的船会漂。', '### Built-in tutorial']) {
      const base = plan(ENGLISH.replace('**You can try:**', `${line}\n\n**You can try:**`));
      expect(read(renderGamePlanFile(base), base)).toEqual(base);
      expect(read(renderGamePlanFile(plan()).replace('**You can try:**', `${line}\n\n**You can try:**`), plan()).stages[0]!.built).toBeUndefined();
    }
    // What the approved plan already said there is not the agent's note, however much it looks like one.
    const base = plan(ENGLISH.replace('**You can try:**', '### Built\n\nA raft of driftwood.\n\n**You can try:**'));
    const after = read(renderGamePlanFile(base).replace('Pictures: 6', 'Pictures: 6\n\nBuilt: as planned'), base);
    expect(after.stages[0]).toEqual({ ...base.stages[0], built: 'as planned' });
  });

  it('keeps a stage whose id was lost, by its title and then its number', () => {
    const document = plan();
    const text = renderGamePlanFile(document).replace(/ <!-- s\d -->/gu, '').replace('Stage 2: Things worth diving for', 'Stage 2: Treasure');
    expect(read(text, document).stages.map(stage => [stage.id, stage.title])).toEqual([
      ['s1', 'Dive once and come back'], ['s2', 'Treasure'], ['s3', 'Finish the game'],
    ]);
  });

  it('takes a stage written in the place of another for one dropped and one added', () => {
    const document = plan();
    for (const marks of [true, false]) {
      const text = renderGamePlanFile(document).replace(/## Stage 2: Things worth diving for <!-- s2 -->[\s\S]*?(?=\n## Stage 3)/u, '## Stage 2: A storm\n\nWaves.\n');
      const after = read(marks ? text : text.replace(/ <!-- s\d -->/gu, ''), document);
      expect(after.stages.map(stage => stage.id)).toEqual(['s1', 's91', 's3']);
      expect(compareGamePlans(document, after).filter(gamePlanChangeNeedsApproval).map(change => change.kind)).toEqual(['add', 'drop']);
    }
  });

  it.each([
    ['between two stages, numbers left alone', (text: string) => text.replace('## Stage 3:', '## Stage 3: A storm\n\nWaves.\n\n## Stage 3:'), ['s1', 's2', 's91', 's3']],
    ['at the end of the file', (text: string) => `${text}\n## Stage 4: A storm\n\nWaves.\n`, ['s1', 's2', 's3', 's91']],
    ['on a plain line', (text: string) => text.replace('\n---\n', '\nStage 4: A storm\n\nWaves.\n\n---\n'), ['s1', 's2', 's3', 's91']],
    ['with an id the agent made up', (text: string) => text.replace('\n---\n', '\n## New stage: A storm <!-- s4 -->\n\nWaves.\n\n---\n'), ['s1', 's2', 's3', 's91']],
    ['copied from another stage with its id', (text: string) => text.replace('\n---\n', '\n## Stage 4: A storm <!-- s2 -->\n\nWaves.\n\n---\n'), ['s1', 's2', 's3', 's91']],
  ])('finds a new stage written %s', (_name, edit, order) => {
    const document = plan();
    const after = read(edit(renderGamePlanFile(document)), document);
    expect(after.stages.map(stage => stage.id)).toEqual(order);
    expect(after.stages.find(stage => stage.id === 's91')).toEqual({ id: 's91', title: 'A storm', body: 'Waves.' });
    expect(after.rest).toBe(document.rest);
    expect(compareGamePlans(document, after).map(change => change.kind)).toEqual(['add']);
  });

  it.each([
    ['every heading renumbered around a new stage', (text: string) => text.replace('Stage 3: Finish the game <!-- s3 -->', 'Stage 4: Finish the game').replace('Stage 2: Things worth diving for <!-- s2 -->', 'Stage 3: Things worth diving for')
      .replace('## Stage 3: Things', '## Stage 2: A storm\n\nWaves.\n\n## Stage 3: Things'), ['s1', 's91', 's2', 's3']],
    ['a stage pasted twice', (text: string) => text.replace('## Stage 3:', '## Stage 2: Things worth diving for <!-- s2 -->\n\nShells again.\n\n## Stage 3:'), ['s1', 's2', 's91', 's3']],
    ['a rule drawn between the stages', (text: string) => text.replace(/\n\n## Stage ([23])/gu, '\n\n---\n\n## Stage $1'), ['s1', 's2', 's3']],
    ['headings of another size', (text: string) => text.replace(/^## Stage/gmu, '#### Stage'), ['s1', 's2', 's3']],
  ])('keeps every stage and its text with %s', (_name, edit, order) => {
    const document = plan();
    const after = read(edit(renderGamePlanFile(document)), document);
    expect(after.stages.map(stage => stage.id)).toEqual(order);
    expect(after.stages.filter(stage => stage.id !== 's91')).toEqual(document.stages);
    expect(after.about).toBe(document.about);
    expect(after.rest).toBe(document.rest);
  });

  // An agent that lets the marks follow the numbers moves every mark to another stage.
  const heading = (number: number, title: string) => `## Stage ${number}: ${title} <!-- s${number} -->`;
  const DIVE = 'Dive once and come back', TREASURE = 'Things worth diving for', FINISH = 'Finish the game';
  it.each([
    ['a new stage between them', (text: string) => text.replace(heading(3, FINISH), heading(4, FINISH)).replace(heading(2, TREASURE), `${heading(2, 'A storm')}\n\nWaves.\n\n${heading(3, TREASURE)}`), ['s1', 's91', 's2', 's3'], [['add', 'A storm']]],
    ['a new stage before one that got another title', (text: string) => text.replace(heading(3, FINISH), heading(4, FINISH)).replace(heading(2, TREASURE), `${heading(2, 'A storm')}\n\nWaves.\n\n${heading(3, 'Treasure')}`), ['s1', 's91', 's2', 's3'], [['add', 'A storm'], ['edit', 'Treasure']]],
    ['a stage cut', (text: string) => text.replace(/## Stage 2:[\s\S]*?(?=## Stage 3)/u, '').replace(heading(3, FINISH), heading(2, FINISH)), ['s1', 's3'], [['drop', TREASURE]]],
    ['two stages swapped', (text: string) => {
      const [, first, second, third] = /(## Stage 1:[\s\S]*?)(## Stage 2:[\s\S]*?)(## Stage 3:[\s\S]*?)(?=---)/u.exec(text)!;
      return text.replace(first! + second! + third!, second!.replace(heading(2, TREASURE), heading(1, TREASURE)) + first!.replace(heading(1, DIVE), heading(2, DIVE)) + third!);
    }, ['s2', 's1', 's3'], [['order', '']]],
  ])('knows the stages by their titles when the marks were renumbered with the headings: %s', (_name, edit, order, changes) => {
    const document = plan(), after = read(edit(renderGamePlanFile(document)), document);
    expect(after.stages.map(stage => stage.id)).toEqual(order);
    expect(compareGamePlans(document, after).map(change => [change.kind, change.title])).toEqual(changes);
  });

  it('keeps an overview of the stages written above or below them as plain text', () => {
    const document = plan();
    const overview = '- Stage 1: done\n- Stage 2: next\n- Stage 4: maybe a storm';
    const below = read(renderGamePlanFile(document).replace('## Art', `## Where we are\n\n${overview}\n\n## Art`), document);
    const above = read(renderGamePlanFile(document).replace('## Stage 1:', `${overview}\n\n## Stage 1:`), document);
    for (const after of [above, below]) expect(after.stages).toEqual(document.stages);
    expect(below.rest).toContain(overview);
    expect(above.about).toContain(overview);
  });

  it('keeps the stages of a plan rewritten in the other language', () => {
    const document = plan();
    const after = read(`# 提灯潜水\n\n安静的潜水游戏。\n\n## 阶段 1：下潜一次再回来\n\n海和灯。\n\n图片：6\n\n做出来：灯是火把。
\n## 阶段 2：值得下潜的东西\n\n贝壳和沉船。\n\n图片：9\n\n## 阶段 3：完成游戏\n\n标题、暂停。\n\n---\n\n## 美术\n\n十五张图。\n`, document);
    expect(after.stages.map(stage => [stage.id, stage.title, stage.built])).toEqual([
      ['s1', '下潜一次再回来', '灯是火把。'], ['s2', '值得下潜的东西', undefined], ['s3', '完成游戏', undefined],
    ]);
    expect([after.about, after.rest]).toEqual(['# 提灯潜水\n\n安静的潜水游戏。', '## 美术\n\n十五张图。']);
    // Only the words changed: nothing here is a stage more or less, or more pictures.
    expect(compareGamePlans(document, after).some(gamePlanChangeNeedsApproval)).toBe(false);
  });

  it('keeps text added after the last stage, wherever it now belongs', () => {
    const document = plan();
    const after = read(renderGamePlanFile(document).replace('\n---\n', '\nThe credits name the lighthouse keeper.\n\n---\n'), document);
    expect(after.stages[2]!.body).toContain('The credits name the lighthouse keeper.');
    expect(compareGamePlans(document, after).map(change => [change.kind, change.stageId])).toEqual([['edit', 's3']]);
  });

  it('does not take a list of art per stage for more stages', () => {
    const document = { ...plan(), rest: '## Art\n\n### Stage 1: 5 images\n\nDiver.\n\n### Stage 2: 3 images\n\nShop.' };
    expect(read(renderGamePlanFile(document), document)).toEqual(document);
  });

  it('does not take that list for stages when a stage goes or a new one still waits', () => {
    const document = { ...plan(), rest: '## Art\n\n### Stage 1 – 5 pictures\n\nDiver.\n\n### Stage 2 – 3 pictures\n\nShop.\n\n### Stage 3 – 1 picture\n\nTitle.' };
    const file = renderGamePlanFile(document);
    const dropped = read(file.replace(/## Stage 2:[\s\S]*?(?=## Stage 3)/u, ''), document);
    expect(compareGamePlans(document, dropped).map(change => [change.kind, change.title])).toEqual([['drop', 'Things worth diving for']]);
    expect(read(renderGamePlanFile(dropped), dropped)).toEqual(dropped);
    const added = read(`${file.replace('\n---\n', '\n## Stage 4: A storm\n\nWaves.\n\n---\n')}\n### Stage 4 – 3 pictures\n\nClouds.\n`, document);
    expect(compareGamePlans(document, added).map(change => [change.kind, change.title])).toEqual([['add', 'A storm'], ['rest', '']]);
    expect(read(renderGamePlanFile(added, { unnumbered: new Set(['s91']) }), added)).toEqual(added);
    // The same entry with its text changed is still one of the list.
    expect(compareGamePlans(dropped, read(renderGamePlanFile(dropped).replace('Stage 3 – 1 picture', 'Stage 3 – 2 pictures'), dropped)).map(change => change.kind)).toEqual(['rest']);
  });

  it('ignores the list of changes even when the agent rewrote it', () => {
    const document = plan();
    const text = renderGamePlanFile(document, { changes: ['Added stage "x".'] });
    expect(read(text.replace('<!-- openpixo:changes -->\n\n', ''), document)).toEqual(document);
    expect(read(`${text}- Stage 9: mine\n`, document)).toEqual(document);
  });

  it.each([
    ['no-stages', () => 'Just notes.'],
    ['merge-conflict', (text: string) => `<<<<<<< HEAD\n${text}`],
    ['too-long', (text: string) => text + 'x'.repeat(GAME_PLAN_FILE_MAX_CHARS)],
    ['too-many-stages', (text: string) => text + Array.from({ length: 12 }, (_, i) => `\n## New stage: more ${i}\n`).join('')],
  ])('says why it cannot be read: %s', (problem, edit) => {
    const document = plan();
    expect(readGamePlanFile(edit(renderGamePlanFile(document)), document, ids())).toEqual({ document: null, problem });
  });
});

describe('the plan file, as agents really write it', () => {
  const document = plan();
  const file = renderGamePlanFile(document);
  const listed = renderGamePlanFile(document, { changes: ['Changed stage "Finish the game" (built). The user said: "shorter"'] });

  it('finds a stage added at the end of the file, below the app\'s list of changes', () => {
    const after = read(`${listed}\n## Stage 4: A storm\n\nWaves.\n`, document);
    expect(after.stages.at(-1)).toEqual({ id: 's91', title: 'A storm', body: 'Waves.' });
    expect(after.rest).toBe(document.rest);
  });

  it('keeps a paragraph added below the list of changes', () => {
    expect(JSON.stringify(read(`${listed}\nThe credits name the lighthouse keeper.\n`, document))).toContain('lighthouse keeper');
  });

  it('can still be read when a long game has a long list of changes', () => {
    const changes = Array.from({ length: 150 }, () => `Changed stage "Things worth diving for" (built). The user said: "${'more shells '.repeat(35)}"`);
    expect(read(renderGamePlanFile(document, { changes }), document)).toEqual(document);
  });

  it.each([
    ['after the stages', (plan: GamePlanDocument) => { plan.rest = '## Changes\n\nThe tide turns at noon.\n\n## Art\n\nTen pictures.'; }],
    ['in a stage', (plan: GamePlanDocument) => { plan.stages[0]!.body += '\n\n### Changes\n\nThe tide turns at noon.'; }],
  ])('keeps a section of the plan\'s own that is called Changes, %s', (_name, edit) => {
    const own = plan();
    edit(own);
    expect(read(renderGamePlanFile(own), own)).toEqual(own);
  });

  it.each([
    ['nobody closed', '```\n~ ~ ~\n  o'],
    ['on one line', '```npm run dev```'],
  ])('keeps the stages after a code block %s', (_name, block) => {
    const after = read(file.replace('Pictures: 6', `${block}\n\nPictures: 6`), document);
    expect(after.stages.map(stage => stage.id)).toEqual(['s1', 's2', 's3']);
    expect(after.stages.slice(1)).toEqual(document.stages.slice(1));
    // The app writes the file again, so reading must not add to it each time.
    expect(read(renderGamePlanFile(after), after)).toEqual(after);
  });

  it.each(['Stage 2.5: A storm', 'Stage 4 (new): A storm', 'Stage 4 - A storm', '阶段 4（新增）：A storm', 'Stage 2b: A storm', 'Stage 4. A storm', 'Stage 4 A storm', 'Stage 4 (new) A storm',
    'New stage (waiting): A storm', 'New stage - A storm', 'Bonus stage: A storm', 'Extra stage 4: A storm', '新增阶段：A storm', '新阶段（等同意）：A storm', '额外阶段：A storm', '阶段四：A storm', '阶段四 A storm', '第 4 阶段：A storm', '第四阶段：A storm',
    'Stage four: A storm', 'Stage IV: A storm', 'Stage Twelve - A storm', 'Stage X (new): A storm',
    // The number was already taken, but it stands with the stages.
    'Stage 3: A storm'])('asks the user about a new stage headed "%s"', heading => {
    for (const place of ['\n---\n', '\n## Stage 3:']) {
      const after = read(file.replace(place, `\n## ${heading}\n\nWaves.\n${place}`), document);
      expect(compareGamePlans(document, after).map(change => [change.kind, change.title, change.after?.text])).toEqual([['add', 'A storm', 'Waves.']]);
    }
  });

  it.each([
    ['a heading of the plan\'s own beside the stages', '## Art\n\nInk.'],
    ['a small heading inside a stage', '### Bonus stage: ring run\n\nFly through the rings.'],
    ['a small heading that only starts like a stage', '### Stage 2 numbers\n\nThree shells.'],
    ['a sentence that starts like one', '## Stage one is the smallest\n\nThree shells.'],
  ])('asks about no stage for %s', (_name, text) => {
    const after = read(file.replace('\n## Stage 3:', `\n${text}\n\n## Stage 3:`), document);
    expect(after.stages.map(stage => stage.id)).toEqual(['s1', 's2', 's3']);
    expect(JSON.stringify(after)).toContain(text.split('\n').at(-1));
  });

  it('still knows a stage whose heading kept only its mark and number', () => {
    const after = read(file.replace('Stage 2: Things worth diving for', 'Stage 2'), document);
    expect(after).toEqual(document);
    for (const heading of ['Stage 4', 'Stage 4:']) expect(read(file.replace('\n---\n', `\n## ${heading}\n\nWaves.\n\n---\n`), document).stages.at(-1)).toEqual({ id: 's91', title: heading, body: 'Waves.' });
  });

  it.each(['### Built: One dive works.', '*Built:* One dive works.', '---\n\nBuilt: One dive works.'])('reads the note on how a stage came out from %j', built => {
    const after = read(file.replace('Pictures: 6\n', `Pictures: 6\n\n${built}\n`), document);
    expect(after.stages[0]).toEqual({ ...document.stages[0], built: 'One dive works.' });
    expect(compareGamePlans(document, after)).toEqual([]);
  });

  it.each([
    ['above the pictures', (text: string) => text.replace('\n\nPictures: 6', '\n\nBuilt: One dive works.\n\nIt is dark.\n\nPictures: 6')],
    ['above the pictures, with no line between', (text: string) => text.replace('\n\nPictures: 6', '\n\nBuilt: One dive works.\n\nIt is dark.\nPictures: 6')],
    ['right under the heading', (text: string) => text.replace(' <!-- s1 -->', ' <!-- s1 -->\n\nBuilt: One dive works.\n\nIt is dark.')],
  ])('leaves the text of the plan with the plan when that note is written %s', (_name, edit) => {
    const after = read(edit(file), document);
    expect(after.stages[0]).toEqual({ ...document.stages[0], built: 'One dive works.\n\nIt is dark.' });
    expect(compareGamePlans(document, after)).toEqual([]);
  });

  it('notices more pictures written below that note, and leaves a number in the note alone', () => {
    const built = read(file.replace('Pictures: 6\n', 'Pictures: 6\n\nBuilt: One dive works.\n\nPictures: 7 used, one twice.\n'), document);
    expect(compareGamePlans(document, built)).toEqual([]);
    expect(built.stages[0]!.built).toContain('7 used');
    const text = renderGamePlanFile(built);
    const more = read(text.replace('Pictures: 6\n\nBuilt: One dive works.', 'Built: One dive works.\n\nPictures: 16'), built);
    expect(compareGamePlans(built, more)).toMatchObject([{ kind: 'edit', stageId: 's1', pictures: { before: 6, after: 16 } }]);
    expect(more.stages[0]!.built).toBe(built.stages[0]!.built);
    const finish = read(file.replace('Title, pause and endings.', 'Title, pause and endings.\n\nBuilt: As planned.'), document);
    expect(compareGamePlans(finish, read(renderGamePlanFile(finish).replace('As planned.', 'As planned.\n\nPictures: 12'), finish))).toMatchObject([{ kind: 'edit', stageId: 's3', pictures: { before: null, after: 12 } }]);
  });

  it('keeps bold words at the start of that note', () => {
    const after = read(file.replace('Pictures: 6\n', 'Pictures: 6\n\n**Built:** **One** dive works.\n'), document);
    expect(after.stages[0]!.built).toBe('**One** dive works.');
    expect(read(renderGamePlanFile(after), after)).toEqual(after);
  });

  it('takes a heading set in bold for the same title', () => {
    expect(read(file.replace('Stage 2: Things worth diving for', '**Stage 2: Things worth diving for**'), document)).toEqual(document);
  });

  it('keeps the last stage when the marks are lost and a new stage took its number', () => {
    const after = read(file.replace(/ <!-- s\d -->/gu, '').replace('## Stage 3:', '## Stage 3: A storm\n\nWaves.\n\n## Stage 3:'), document);
    expect(after.stages.map(stage => [stage.id, stage.title])).toEqual([
      ['s1', 'Dive once and come back'], ['s2', 'Things worth diving for'], ['s91', 'A storm'], ['s3', 'Finish the game'],
    ]);
  });

  it('knows the stages by their text when the marks and titles are lost and a new stage took a number', () => {
    let renamed = file.replace(/ <!-- s\d -->/gu, '').replace('## Stage 1:', '## Stage 1: A storm\n\nWaves.\n\n## Stage 1:');
    for (const stage of document.stages) renamed = renamed.replace(stage.title, `${stage.title}, again`);
    expect(read(renamed, document).stages.map(stage => stage.id)).toEqual(['s91', 's1', 's2', 's3']);
  });

  it('knows a renamed stage by its text under renumbered marks, also with the note written above that text', () => {
    const [first, second, third] = document.stages.map(stage => stage.body);
    const text = `## Stage 1: Shells <!-- s1 -->\n\nBuilt: Two shells and a wreck.\n\n${second}\n\n## Stage 2: Finish the game <!-- s2 -->\n\n${third}\n\n## Stage 3: Dive once and come back <!-- s3 -->\n\n${first}\n`;
    const after = read(text, document);
    expect(after.stages.map(stage => [stage.id, stage.title, stage.built])).toEqual([['s2', 'Shells', 'Two shells and a wreck.'], ['s3', 'Finish the game', undefined], ['s1', 'Dive once and come back', undefined]]);
    expect(after.stages[0]!.body).toBe(second);
  });

  it.each(['Stage 2 (new): A storm', '阶段 2（新增）：A storm'])('asks about "%s" below the art list too, although the number is taken', heading => {
    const after = read(`${file}\n## ${heading}\n\nWaves.\n`, document);
    expect(compareGamePlans(document, after).map(change => [change.kind, change.title])).toEqual([['add', 'A storm']]);
  });

  it('takes numbered headings inside a stage that count from one again for its text', () => {
    const phases = '### Stage one: asleep\n\nSnores.\n\n### Stage two: awake\n\nHunts.\n\n### Stage 9: gone\n\nFlies off.';
    const after = read(file.replace(/(## Stage 2:[^\n]*\n)/u, `$1\n${phases}\n`), document);
    expect(after.stages.map(stage => stage.id)).toEqual(document.stages.map(stage => stage.id));
    expect(after.stages[1]!.body).toContain('### Stage one: asleep');
    expect(after.stages[1]!.body).toContain('### Stage 9: gone');
  });

  it.each(['New stage art', 'Additional stage art', 'Bonus stage ideas', 'Another stage idea', '新阶段 美术', 'Stage 4 art'])('takes "%s" below the stages for a list, not for a stage', heading => {
    const after = read(`${file}\n## ${heading}\n\n- a pier\n`, document);
    expect(compareGamePlans(document, after).map(change => change.kind)).toEqual(['rest']);
    expect(after.rest).toContain(`## ${heading}\n\n- a pier`);
  });

  it('keeps what the plan says on the line that ends with the approve button', () => {
    const approved = CHINESE.replace('成品包含：标题画面、操作提示。', '成品包含：标题画面、操作提示。请点上方的「批准计划，开始制作」。');
    expect(plan(approved).rest).toBe('成品包含：标题画面、操作提示。');
  });
});

describe('a file nobody edited', () => {
  /** What an approved plan or an agent can put into a plan that looks like the app's own marks and headings. */
  const TEXTS = [
    '### Stage 1 – 5 pictures\n\nDiver.\n\n### Stage 5 – 3 pictures\n\nClouds.', '### Stage 7: 2 images', '### Stage 2', '### New stage: maybe a storm', '### Bonus stage: ring run', '### Extra stages: ideas',
    '### How the stages work', '### 各阶段美术', '### 阶段五：以后再说', '### 第 6 阶段：以后再说', '### Stage 9 art', '### Stage 2b: wreck',
    '- Stage 1 is the smallest one\n- [ ] Stage 5 - later\n1. Shells\n2. A wreck', '### Changes\n\n- Added the tide.\n- Dropped the net.', '### 改动记录\n\n- 加了潮水。',
    'Built: from driftwood\n\nIt floats.\n\nPictures: 3', '- 做出来：一间屋子，一口钟\n\n图片：4', '**做出来的样子**：旧', '### As built: a raft', '```\nBuilt: in code\n# title\n---\n```', '```\nnever closed', '~~~\nnever closed either', '    ```\nindented',
    '```npm run dev```', '---\n\nBelow a rule.', '***', '> OpenPixo: finished', '> A quote', '<!-- openpixo:changes -->', '<!-- s2 -->', '### Shop <!-- s3 -->', '**Pictures: about 10**', 'Pictures: 4\nPictures: 6 (storm)', '| Stage 1 | 5 |\n|---|---|\n| Stage 5 | 3 |',
  ];
  const large = (text: string) => text.replace(/^### /gmu, '## ');
  const same = (document: GamePlanDocument, unnumbered = new Set<string>()) => {
    const file = renderGamePlanFile(document, { intro: ['The plan.'], stages: { s1: ['finished'] }, unnumbered, changes: ['Changed stage "x" (built).'] });
    for (const text of [file, renderGamePlanFile(document, { unnumbered })]) expect(read(text, document)).toEqual(document);
  };

  it.each(TEXTS)('reads back as no change with %j in the approved plan', text => {
    for (const written of [text, large(text)]) {
      for (const source of [ENGLISH.replace('## One minute of play', `${written}\n\n## One minute of play`), ENGLISH.replace('Pictures: 6', `Pictures: 6\n\n${written}`), ENGLISH.replace('\n## Art', `\n---\n\n${written}\n\n## Art`),
        ENGLISH.replace('Title, pause and endings.', `Title.\n\n${written}`), `${ENGLISH.slice(0, ENGLISH.indexOf('Press "Approve'))}${written}\n\nReady for approval.`]) {
        const document = gamePlanDocument(source);
        // Some of these lines are stages to the approval check, so such a plan is never approved.
        if (document) same(document);
      }
    }
  });

  it.each(TEXTS)('reads back as no change once an agent wrote %j into it', text => {
    const document = plan(), file = renderGamePlanFile(document).replace('\n## Stage 3:', '\n## New stage: A storm\n\nWaves.\n\nPictures: 2\n\n## Stage 3:');
    for (const written of [text, large(text)]) {
      for (const place of ['\n## One minute', '\nPictures: 9', '\n## Stage 3:', '\n---\n', '\n## Art']) {
        const result = readGamePlanFile(file.replace(place, `\n${written}\n${place}`), document, ids());
        if (result.document) same(result.document, new Set(result.document.stages.filter(stage => Number(stage.id.slice(1)) > 90).map(stage => stage.id)));
      }
    }
  });
});

describe('compareGamePlans', () => {
  const change = (edit: (document: GamePlanDocument) => void) => {
    const before = plan(), after = structuredClone(before);
    edit(after);
    return compareGamePlans(before, after);
  };

  it('waits for a yes when a stage comes or goes, or needs more pictures', () => {
    const [drop] = change(document => { document.stages.splice(1, 1); });
    expect(drop).toMatchObject({ kind: 'drop', stageId: 's2', title: 'Things worth diving for', place: 's1', after: null });
    const [add] = change(document => { document.stages.push({ id: 's4', title: 'A storm', body: 'Waves.' }); });
    expect(add).toMatchObject({ kind: 'add', stageId: 's4', place: 's3', before: null });
    const [more] = change(document => { document.stages[0]!.body = document.stages[0]!.body.replace('6', '8'); });
    expect(more).toMatchObject({ kind: 'edit', stageId: 's1', pictures: { before: 6, after: 8 } });
    expect([drop, add, more].map(item => gamePlanChangeNeedsApproval(item!))).toEqual([true, true, true]);
  });

  it('waits for a yes when a stage that named no number of pictures now does', () => {
    const before = plan(), after = plan();
    before.stages[0]!.body = 'Dive once.';
    after.stages[0]!.body = 'Dive once.\n\nPictures: 12';
    expect(compareGamePlans(before, after)).toMatchObject([{ kind: 'edit', pictures: { before: null, after: 12 } }]);
    after.stages[0]!.body = 'Dive once.\n\nPictures: 0';
    expect(compareGamePlans(before, after).some(gamePlanChangeNeedsApproval)).toBe(false);
  });

  it.each(['4 + 6 for the storm', 'about 10', '约 12', '6 张 + 4 张', '原来 6 张，现在 12 张', '共 12 张', 'ten', '8-10', '10+', '1000', '3 each'])('waits for a yes when the new amount is not one plain number: %s', said => {
    expect(change(document => { document.stages[0]!.body = document.stages[0]!.body.replace('Pictures: 6', `**Pictures:** ${said}`); })).toMatchObject([{ kind: 'edit', pictures: { before: 6, after: null, said } }]);
  });

  it('adds up several lines of pictures', () => {
    const pictures = (from: string, to: string) => {
      const before = plan(), after = plan();
      before.stages[0]!.body = `Dive once.\n\n${from}`;
      after.stages[0]!.body = `Dive twice.\n\n${to}`;
      return compareGamePlans(before, after)[0]!.pictures;
    };
    expect(pictures('Pictures: 6', 'Pictures: 6\nPictures: 4 (storm)')).toEqual({ before: 6, after: 10 });
    expect(pictures('Pictures: 6', '- Pictures: 6 images\n- Pictures: more for the storm')).toEqual({ before: 6, after: null, said: '6 images + more for the storm' });
    // One number for all of it, with what it is made of behind it.
    expect(pictures('Pictures: 6', 'Pictures: 10 (4 rain, 6 storm)')).toEqual({ before: 6, after: 10 });
    expect(pictures('Pictures: 6\nPictures: 4', '图片：10 张（雨 4，风 6）。')).toBeUndefined();
    // Fewer, none, or no line at all: nothing to say yes to.
    for (const less of ['Pictures: 5', 'Pictures: 0', 'Pictures: none', '图片：无', '']) expect(pictures('Pictures: 6', less)).toBeUndefined();
    // What was approved in words stays approved while those words stay.
    expect(pictures('Pictures: about 10', 'Pictures:  about 10')).toBeUndefined();
    expect(pictures('Pictures: about 10', 'Pictures: about 20')).toEqual({ before: null, after: null, said: 'about 20' });
    expect(pictures('Pictures: about 10', 'Pictures: 10')).toEqual({ before: null, after: 10 });
    // The amount stands in a list under its label.
    expect(pictures('Pictures: 6', 'Pictures:\n\n- diver 4\n- storm 9\n\nMore text.')).toEqual({ before: 6, after: null, said: 'diver 4, storm 9' });
  });

  it('only lists anything else', () => {
    const differences = change(document => {
      document.about += '\n\nThe diver is an otter.';
      document.rest += '\n\nNo music.';
      document.stages[1]!.title = 'Treasure';
      document.stages[0]!.body = document.stages[0]!.body.replace('6', '5');
      document.stages.reverse();
    });
    expect(differences.map(item => item.kind)).toEqual(['about', 'edit', 'edit', 'order', 'rest']);
    expect(differences.some(gamePlanChangeNeedsApproval)).toBe(false);
  });

  it('does not list a change of spacing', () => {
    expect(change(document => { document.stages[0]!.body = document.stages[0]!.body.replace(/\n\n/gu, '\n'); })).toEqual([]);
  });
});
