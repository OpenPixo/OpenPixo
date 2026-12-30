import { describe, expect, it } from 'vitest';
import { gameStageScreens, readGamePlanFile, type GamePlanDocument } from '../src/api/game-plan-file.js';
import { checkedGameMomentClaims, gameMomentClaims, gameMomentLines, gameMomentsOf, gamePlanMoments, parseGameMoment, type GameMomentSighting } from '../src/api/game-moments.js';
import type { GamePlaytestStep } from '../src/api/game-project.js';
import { orchard, planView } from './game-plan-view-fixture.js';

const NONE: GamePlanDocument = { locale: 'en', about: '', rest: '', stages: [] };
function planOf(text: string): GamePlanDocument {
  let id = 0;
  return readGamePlanFile(text, NONE, () => `n${id += 1}`).document!;
}
const promises = (text: string) => {
  const plan = planOf(text);
  return gamePlanMoments({ ...plan, stages: plan.stages.map(stage => ({ id: stage.id, screens: gameStageScreens(stage) })) })
    .map(({ stageId, name, big }) => [plan.stages.findIndex(stage => stage.id === stageId) + 1, name, ...(big ? ['big'] : [])]);
};

// The lines are shortened from plans that agents wrote in the first bench round and in three larger games.
const CAMP = `# Bonfire Lord

You lead a forest camp for three days.

## The whole game

- **Forest campfire clearing** — 1 screen wide, 1 screen high; farm 8 plots; shown in \`art/references/01-1-play.png\` (and snow-covered in \`art/references/04-4-result.png\`); Stage 1.
- **Evening ritual** — each dusk you pick 1 of 3 rituals (\`月亮仪式\`, \`火舞\`) that transforms all followers; shown in \`art/references/03-3-big-moment.png\`; Stage 1.
- **First snow (\`第一场雪\`)** — after Night 3, snow falls over the camp; shown in \`art/references/04-4-result.png\`; Stage 1.

## The finished game

- **Pause and settings** — \`Esc\` opens one shared panel; Stage 1.

## Stage 1: Complete three-day camp <!-- s1 -->

Everything.

Screen target: Camp = art/references/01-1-play.png
Screen target: Evening ceremony = art/references/03-3-big-moment.png
`;

describe('what a plan promises', () => {
  it('reads places and story moments with their stage, and not the menus', () => {
    expect(promises(CAMP)).toEqual([[1, 'Forest campfire clearing'], [1, 'Evening ritual', 'big'], [1, 'First snow']]);
  });

  it.each([
    ['a colon inside the bold name', '- **Broken Bridge battle (断桥之誓):** 1 screen; built in Stage 1.', 'Broken Bridge battle'],
    ['a size between the name and its colon', '- **菌子坡 (Glowing Slope)** (Section 1, 1 screen wide, leads to 树洞): Slopes and gaps; Stage 1.', '菌子坡'],
    ['a plain line with a dash', 'Booster Pick Card — 1 portrait overlay over the frozen harbour; Stage 1.', 'Booster Pick Card'],
    ['a plain line with a colon', '- Midnight Stalker and Strange Catch: Hook a glowing catch as fear climbs; Stage 1.', 'Midnight Stalker and Strange Catch'],
    ['a time in the name', '- Title & 23:48 Lights-Out Intro: A title over the rainy station; Stage 1.', 'Title & 23:48 Lights-Out Intro'],
    ['a prefix for the story', '- **Story — Awakening 焚牙**: Equipping it for the first time; Stage 1.', 'Awakening 焚牙'],
    ['a wide space, in Chinese', '- **天堂陨落**　标题画面呈现破碎的天使像。阶段1。', '天堂陨落'],
    ['a Chinese line that names its stage last', '- 破晓一瞬：击倒魔王后天亮片刻，由阶段 1 制作。', '破晓一瞬'],
    ['a bracket of its own', 'Siege begins (Story moment 1): Cats march onto the drawbridge; Stage 1.', 'Siege begins'],
  ])('takes the name from %s', (_, line, name) => {
    expect(promises(`About.\n\n## The whole game\n\n${line}\n\n## Stage 1: All of it\n\nPlay.\n`)).toEqual([[1, name]]);
  });

  it('reads tables of a large Chinese game, and leaves out its amounts', () => {
    expect(promises(`《龙骨城》

## 整个游戏

### 完整内容

| 内容 | 成品规模 |
|---|---|
| 英雄 | 哈康、加文 |

### 世界与关卡

| 地点 | 大小与连接 | 画面依据 | 制作 |
|---|---|---|---|
| 龙骨城大街 | 1 屏 | 按 \`town.png\` | 阶段 1～2 |
| 埋沙长廊 | 6 屏，15 级开放 | 需要补图 | 2 |

### 世界故事

- **失踪的加隆**：在黄沙遗迹深处遇见龙心王。使用 \`boss-garon.png\`，阶段 2。

## 阶段 1：大街

走走看。

## 阶段 2：遗迹

打首领。
`)).toEqual([[1, '龙骨城大街'], [2, '埋沙长廊'], [2, '失踪的加隆']]);
  });

  it('adds a big moment that only a screen of the stage names', () => {
    // 消除 (r1): the plan's harbour line named every picture, and nobody ever looked at the biggest combination.
    expect(promises(`Fish.

## The whole game

Frozen Harbour & Board — 1 portrait screen; shown in \`art/references/01-1-play.png\` and \`art/references/03-3-big-moment.png\`; Stage 1.

## Stage 1: Harbour

Screen target: Board = art/references/01-1-play.png
Screen target: Rainbow and rocket together = art/references/03-3-big-moment.png
`)).toEqual([[1, 'Frozen Harbour & Board'], [1, 'Rainbow and rocket together', 'big']]);
  });

  it('skips heads and notes about the story as a whole', () => {
    expect(promises(`A shop.

## The whole game

**Places (all in Stage 1):**

- **Shop floor:** One room; Stage 1.
- **Story:** No linear story, only better evenings; covered in Stage 1.
- Length: about four minutes in Stage 1.

## Stage 1: The shop

Sell.
`)).toEqual([[1, 'Shop floor']]);
  });

  it('needs no stage on the lines while there is only one', () => {
    const lines = '## The whole game\n\n- **The pier:** Bait and a bench.\n- **The festival:** Lanterns on the water.\n\n';
    expect(promises(`Fishing.\n\n${lines}## Stage 1: The lake\n\nFish.\n`)).toEqual([[1, 'The pier'], [1, 'The festival']]);
    expect(promises(`Fishing.\n\n${lines}## Stage 1: The lake\n\nFish.\n\n## Stage 2: The sea\n\nFish.\n`)).toEqual([]);
  });

  it('promises nothing for a plan from before, without that section', () => {
    const plan = orchard();
    expect(gamePlanMoments({ ...plan, stages: plan.stages.map(stage => ({ id: stage.id, screens: [] })) })).toEqual([]);
    expect(gameMomentsOf(planView(plan, { states: { s1: 'doing' } }), { at: 1, sightings: [] })).toEqual({ moments: [], tracked: true, currentStage: 1, unseen: [], unknown: [] });
  });
});

describe('what a playtest says its pictures show', () => {
  const wrong = (why: string): never => { throw new Error(why); };
  it('takes a name or a few', () => {
    expect(parseGameMoment(' The ritual ', wrong)).toBe('The ritual');
    expect(parseGameMoment(['The ritual', 'First snow'], wrong)).toEqual(['The ritual', 'First snow']);
    for (const bad of ['', [], [1], ['a', 'b', 'c', 'd', 'e'], { name: 'x' }, 'x'.repeat(201)]) expect(() => parseGameMoment(bad, wrong)).toThrow('pixo game moments');
  });

  it('collects them from the script and from the bursts of a player', () => {
    const script = [{ wait: 100 }, { capture: 'title' }, { capture: 'antlers', moment: 'Evening ritual' }, { burst: 'dance', moment: ['Evening ritual', 'First snow'] }] as unknown as GamePlaytestStep[];
    const claims = gameMomentClaims(script, [{ burst: 'snow', moment: 'First snow' } as never]);
    expect(claims).toEqual([{ moment: 'Evening ritual', picture: 'antlers' }, { moment: 'Evening ritual', picture: 'dance' }, { moment: 'First snow', picture: 'dance' }, { moment: 'First snow', picture: 'snow' }]);
    expect(checkedGameMomentClaims(claims)).toEqual(claims);
    expect(checkedGameMomentClaims(undefined)).toEqual([]);
    for (const bad of ['x', [{ moment: 'x' }], [{ moment: '', picture: 'a' }], [{ moment: 'x', picture: '../a' }], [null]]) expect(checkedGameMomentClaims(bad)).toBeNull();
  });
});

describe('the list beside what was seen', () => {
  const image = { ref: 'r', width: 2, height: 1, path: 'r.jpg' };
  const seen = (sighting: Partial<GameMomentSighting>): GameMomentSighting => ({ picture: 'shot', image, at: 5, ...sighting });
  const camp = planOf(CAMP), view = planView(camp, { states: { [camp.stages[0]!.id]: 'doing' } });
  const list = (...sightings: GameMomentSighting[]) => gameMomentsOf(view, { at: 5, sightings });
  const names = (...sightings: GameMomentSighting[]) => list(...sightings).moments.filter(moment => moment.seen).map(moment => moment.name);

  it('names what no playtest has seen, the big moment first', () => {
    expect(list().unseen).toEqual(['Evening ritual', 'Forest campfire clearing', 'First snow']);
    expect(gameMomentLines(list())).toEqual(['Not seen in a playtest yet: Evening ritual, Forest campfire clearing, First snow.',
      'Play one with its own keys, and name it where you picture it: {"capture":"picture-name","moment":"Evening ritual"}']);
  });

  it('is silent while nothing was ever registered, and about a game whose stages are finished', () => {
    expect(gameMomentsOf(view, null)).toMatchObject({ tracked: false, unseen: [] });
    expect(gameMomentsOf({ ...view, currentStageId: null }, { at: 5, sightings: [] })).toMatchObject({ currentStage: null, unseen: [] });
    expect(gameMomentLines({ unseen: [], unknown: [] })).toEqual([]);
  });

  it.each([
    ['the exact name', { moment: 'evening ritual' }, ['Evening ritual']],
    ['a name with an article', { moment: 'The evening ritual' }, ['Evening ritual']],
    ['a part that only one moment has', { moment: 'ritual' }, ['Evening ritual']],
    ['the name as the plan writes it', { moment: 'First snow (第一场雪)' }, ['First snow']],
    ['a picture called like the moment', { picture: 'first-snow' }, ['First snow']],
    ['the picture it was put beside', { picture: 'dusk', compared: 'art/references/03-3-big-moment.png' }, ['Evening ritual']],
    ['the one of two that has no other picture', { picture: 'end', compared: 'art/references/04-4-result.png' }, ['First snow']],
    // The check of 夏令营 (r1) took this picture before anybody had pressed a key of the ritual.
    ['a label that only sounds like it', { picture: 'ritual-pick' }, []],
  ])('counts %s', (_, sighting, shown) => {
    expect(names(seen(sighting))).toEqual(shown);
  });

  it('keeps the newest picture, and says which names the plan does not have', () => {
    const both = list(seen({ moment: 'Evening ritual', picture: 'old', at: 3 }), seen({ moment: 'Evening ritual', picture: 'new' }), seen({ moment: 'The harvest' }), seen({ moment: 'Forgotten', at: 3 }));
    expect(both.moments[1]!.seen).toEqual({ picture: 'new', image, at: 5 });
    expect(both.unknown).toEqual(['The harvest']);
    expect(gameMomentLines(both)[0]).toBe('Not in the plan by that name: The harvest. `pixo game moments` lists the names.');
  });

  it('keeps the line short in a game of many places', () => {
    expect(gameMomentLines({ unknown: [], unseen: Array.from({ length: 13 }, (_, at) => `Place ${at + 1}`) })[0]).toBe('Not seen in a playtest yet: Place 1, Place 2, Place 3, Place 4, Place 5, Place 6 and 7 more.');
  });
});
