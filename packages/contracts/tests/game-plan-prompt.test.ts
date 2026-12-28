import { describe, expect, it } from 'vitest';
import { approvedVisualTarget } from '../src/api/game-visual.js';
import { ART_BUDGET_ESTIMATE_CREDITS } from '../src/api/art-budget.js';
import { GAME_STAGE_MAX } from '../src/api/game-stage.js';
import {
  GAME_PLAN_APPROVE_LABELS,
  GAME_PLAN_RECORD_MAX_CHARS,
  gamePlanIsPending,
  type GameEngineOption,
} from '../src/api/game-plan.js';
import { GAME_PLAN_FILE, gamePlanDocument, gameStagePictures, renderGamePlanText } from '../src/api/game-plan-file.js';
import type { EngineProfile } from '../src/api/game-project.js';
import type { GameProjectSetup } from '../src/api/game-setup.js';
import {
  composeOpenPixoGamePrompt,
  gameIs3d,
  planEngineLines,
  GAME_ENGINE_BLOCK_HEADING,
  GAME_EXPERIENCE_BLOCK_HEADING,
  GAME_MEDIA_CONTRACT_HEADING,
  GAME_PLAN_STEPS,
  renderGameExperienceBlock,
  renderGamePlanTurnNote,
  renderLanguageRule,
  GAME_PLAN_BLOCK_HEADING,
  GAME_RECIPES_BLOCK_HEADING,
  GAME_SETUP_BLOCK_HEADING,
  GAME_SCREEN_AND_TEXT_HEADING,
  GAME_SHAPE_BLOCK_HEADING,
  GAME_VERIFICATION_BLOCK_HEADING,
  QUESTION_FORM_CONTRACT,
} from '../src/prompts/openpixo-game.js';
import { renderGamePlanEditRules, renderGamePlanFileRules } from '../src/prompts/game-plan-progress.js';
import { gamePlanArtFacts, renderGameMediaGenerationContract, type GameMediaModelCatalog } from '../src/prompts/media-contract.js';
import { orchard } from './game-plan-view-fixture.js';

const engineOptions: GameEngineOption[] = [
  { engine: 'phaser', name: 'Phaser', templates: [{ id: 'phaser3-vite', name: 'Phaser 3 · 2D' }], available: true, missingTools: [] },
  { engine: 'godot', name: 'Godot', templates: [{ id: 'godot4-2d', name: 'Godot 4 · 2D' }], available: false, missingTools: ['godot'] },
];
const artStyles = [{ id: 'pixel-16-bit', title: '16-bit pixel' }];
const planning = { status: 'planning' as const, engineOptions, artStyles };
const catalogue: GameMediaModelCatalog = { image: [], video: [], audioMusic: [], audioSpeech: [], audioSfx: [] };
const phaser: EngineProfile = {
  detectorVersion: 1, engine: 'phaser', confidence: 'certain', evidence: ['package.json'], languages: ['TypeScript'],
  assetRoots: ['public'], importMetadata: 'none', commands: {}, tools: [], detectedAt: 0,
};

function blockOf(prompt: string, heading: string): string {
  const start = prompt.indexOf(heading);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = prompt.indexOf('\n## ', start + heading.length);
  return next < 0 ? prompt.slice(start) : prompt.slice(start, next);
}

describe('a new game is planned before it is built', () => {
  const prompt = composeOpenPixoGamePrompt({ gamePlan: planning });
  const block = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);

  it('walks gameplay, art, engine and tech, the plan and the build in that order', () => {
    const order = ['Gameplay', 'Art', 'Engine and tech', 'Plan', 'Build'].map(step => block.indexOf(`**${step}**`));
    expect(order.every(index => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('labels every planning reply with its step, in the user\'s language', () => {
    expect(block).toContain('Start every planning reply with the step label in the user\'s language');
    expect(block).toContain('"第 2 步 / 共 5 步：画风" / "Step 2 of 5: Art"');
  });

  it('asks through question forms with concrete choices and recommendations, a few at a time', () => {
    expect(block).toContain('<question-form>');
    expect(block).toMatch(/at most 3 questions/i);
    expect(block).toMatch(/concrete options a beginner can pick from/);
    expect(block).toMatch(/recommended one listed first/);
  });

  it('has the user confirm every step before the next, and never skips one because setup answered it', () => {
    expect(block).toMatch(/A step may take several turns/);
    expect(block).toMatch(/end the turn and wait/);
    expect(block).toMatch(/End every step by asking the user to confirm it, and go on to the next step only once they have/);
    expect(block).toMatch(/Two steps never share a form/);
    expect(block).toMatch(/Never skip a step because Game setup answers it/);
    expect(block).toMatch(/starting points to confirm, not settled facts/);
    expect(block).toMatch(/\*\*Plan\*\* \(计划\): only once steps 1 to 3 are confirmed/);
    // The old rules this replaces (owner decision 2026-11-10).
    expect(block).not.toMatch(/Skip whatever/);
  });

  it('settles gameplay with concrete examples and a one-minute description the user confirms', () => {
    expect(block).toMatch(/what the player does second to second, the goal or signs of progress, any win or loss conditions, the controls, what makes it fun or different, and how big the first version is/);
    expect(block).toContain('玩一分钟是这样的');
    expect(block).toMatch(/Ask the user to confirm it or correct it/);
  });

  /*
   * 2026-11-10 beginner audit: a first-timer picked 「一整座小基地、5 种作物、4 种设施、完整四季」
   * over the small version; the agent said 「做的过程仍会分几步」 and moved on.
   */
  it('says once what a bigger first version costs and recommends starting small, then respects the choice', () => {
    const gameplay = block.slice(block.indexOf('1. **Gameplay**'), block.indexOf('2. **'));
    expect(gameplay).toMatch(/bigger first version than the one you recommended/);
    expect(gameplay).toMatch(/more stages, more time and more credits/);
    expect(gameplay).toMatch(/recommend starting with the small version/);
    expect(gameplay).toMatch(/Say it once/);
  });

  /*
   * 2026-12-02 Flash test: with design-lenses.md only linked from the skill, 8 of 8 gameplay
   * turns answered from the prompt and never opened it; the gameplay step has to name it.
   */
  it('points the gameplay step at the design lenses when tools can read them', () => {
    const gameplay = block.slice(block.indexOf('1. **Gameplay**'), block.indexOf('2. **'));
    expect(gameplay).toContain('`game-design-doc` skill is listed');
    expect(gameplay).toContain('`references/design-lenses.md`');
    expect(gameplay).toMatch(/keeping the game as it is/);
    // Same test: two platformer runs searched for the file (the staged skill folder is hidden from
    // file search) at 4-5 credits a turn, and 5 of 8 replies printed the step label twice.
    // The planning tool opens it by path. A runtime without that tool may not have it at all.
    expect(gameplay).not.toContain('if its text is available');
    expect(composeOpenPixoGamePrompt({ gamePlan: planning, planTool: false })).toContain('if its text is available in this turn (skip missing references)');
    expect(gameplay).not.toContain('open that path directly');
    expect(gameplay).toMatch(/do not repeat the label after it/);
    const plain = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, streamFormat: 'plain' }), GAME_PLAN_BLOCK_HEADING);
    expect(plain).not.toContain('design-lenses.md');
  });

  /*
   * 2026-11-10 beginner audit: the plan turn put all six stages in `todowrite`, so the plan
   * message and every build turn after it said 「任务尚未完成 · 本次任务仍有 N 项内容未完成」
   * and offered 「继续剩余任务」, pushing against one stage per turn.
   */
  it('keeps the stages out of the to-do list, while planning and while building', () => {
    expect(block).toMatch(/Do not put the steps or the build stages in your to-do or plan tool/);
    const building = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    expect(building).toMatch(/to-do or plan tool holds only this stage's own steps, never the later stages/);
  });

  it('keeps planning to structured operations and defers build-only capabilities', () => {
    const draft = composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { scope: 'quick' }, imageLook: true,
      mediaContractBlock: renderGameMediaGenerationContract({ planning: true, modelCatalog: { ...catalogue, artBudgetUnset: true } }),
      cloudTools: [{ id: 'other', input: 'text', description: 'unavailable during planning' }] });
    expect(draft).toContain('pixo_plan');
    expect(draft).toContain('styleReference');
    expect(draft).toContain('ask mode');
    expect(draft).not.toMatch(/PIXO_BIN|<<'EOF'|media generate|--prompt-file|other.*unavailable during planning|Wire it in|Long renders/);
    const build = composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, gameSetup: { scope: 'quick' } });
    expect(build).toContain('media generate');
    expect(build).toContain('Wire it in');
    expect(new TextEncoder().encode(draft).length).toBeLessThan(new TextEncoder().encode(build).length / 2);
  });

  it('shows two or three style samples of the confirmed game and keeps the picked one as the reference', () => {
    expect(block).toContain('`pixel-16-bit`');
    expect(block).toContain('16-bit pixel');
    expect(block).toMatch(/Make 2 or 3 small style samples of this game/);
    // A sample is a key image of the game in play, made by the game-key-image skill (2026-11-20:
    // samples asked for as "a mock gameplay screen" came back as posters, and the game copied them).
    expect(block).toMatch(/Each sample is a key image: a screenshot of the confirmed game in play/);
    expect(block).toContain('`game-key-image` skill');
    expect(block).toContain('pixo_plan');
    expect(block).toContain('concept/style-<n>.png');
    // 2026-11-20 agent run: a sample passed --style <id>, the host appended the installed style's
    // own prompt, palette and "no text" list after the Style DNA, and the 960x540 size shrank the
    // render; the same prompt without either came out far richer.
    expect(block).toContain('aspect: "16:9"');
    expect(block).toContain('styleId: "none"');
    expect(block).not.toContain('960x540');
    // No count of planning images (owner, 2026-11-20); a round is still at most three.
    expect(block).not.toMatch(/capped at \d|allows \d+ before approval/);
    expect(block).toContain('at most 3 images a round');
    expect(block).toMatch(/The picked image is the game's style reference/);
    expect(block).toContain('Unless `autoReference` is true, record the pick as advisory');
    expect(block).not.toMatch(/style reference [^\n`]*--(?:auto|manual)/);
    expect(block).toMatch(/never impose a style's own palette/);
    // The style's own palette is only a suggestion; a palette the user set is the requirement.
    const styled = composeOpenPixoGamePrompt({ gamePlan: planning, artStyle: { id: 's', title: 'S', prompt: 'p', negativePrompt: 'n', palette: ['#112233'] } });
    expect(styled).toContain('Style palette, a suggestion that comes with the style and never a requirement (only a palette the user set is one): #112233.');
    expect(styled).not.toContain('Palette: #112233');
  });

  it('makes one sample in each look the user picked to compare, with that look\'s notes', () => {
    const looks = [
      { id: 'cel-anime', title: 'Cel anime', prompt: 'hard-edged shadow bands', negativePrompt: 'photo textures' },
      { id: 'low-poly-3d', title: 'Low-poly 3D', prompt: 'flat facets', negativePrompt: 'smooth shading' },
      ...artStyles,
    ];
    const compare = (setup: GameProjectSetup, extra: object = {}) => blockOf(composeOpenPixoGamePrompt({
      gamePlan: { ...planning, artStyles: looks }, gameSetup: setup, ...extra }), GAME_PLAN_BLOCK_HEADING);
    const text = compare({ art: { styleOptions: ['cel-anime', 'low-poly-3d'] } });
    expect(text).toMatch(/Make 2 small style samples of this game/);
    expect(text).toMatch(/make exactly one sample in each/);
    expect(text).toContain('`cel-anime`: Cel anime. Style notes: hard-edged shadow bands Avoids: photo textures');
    expect(text).toContain('`low-poly-3d`: Low-poly 3D. Style notes: flat facets Avoids: smooth shading');
    expect(text.indexOf('`pixel-16-bit`')).toBeGreaterThan(text.indexOf('only for a later round'));
    expect(text).not.toContain('Candidate styles: pick from these');
    // The user's own count wins over the two samples a quick game gets.
    const three = compare({ scope: 'quick', art: { styleOptions: ['cel-anime', 'low-poly-3d', 'pixel-16-bit'] } });
    expect(three).toMatch(/with 3 style samples and 3 stages/);
    // A provider with no tools can only describe them.
    const words = compare({ art: { styleOptions: ['cel-anime', 'low-poly-3d'] } }, { streamFormat: 'plain' });
    expect(words).toMatch(/Describe each of them for this game/);
    expect(words).not.toContain('`cel-anime`');
  });

  it('offers engines with what this machine really has, and asks for a recommendation', () => {
    expect(block).toContain('`phaser3-vite`');
    expect(block).toMatch(/Godot.*not found on this machine/);
    expect(block).toMatch(/Recommend one that is ready on this machine/);
    expect(block).toMatch(/picks one that is not on this machine, say plainly that it has to be installed/);
  });

  it('raises an engine the starter chose but this computer lacks, offering the ready ones', () => {
    const godot: EngineProfile = { ...phaser, engine: 'godot', importMetadata: 'godot-import', tools: [{ id: 'godot', resolved: false }] };
    const prompt = composeOpenPixoGamePrompt({ gamePlan: planning, engineProfile: godot });
    const engineStep = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
    expect(engineStep).toMatch(/already chosen: Godot, so do not ask which engine again/);
    expect(engineStep).toMatch(/`godot` is not found on this computer/);
    expect(engineStep).toMatch(/install it .* or switch to an engine that runs here \(Phaser\)/);
    expect(engineStep).toMatch(/the written plan starts with installing it/);
    // The engine block says the same for every later turn.
    expect(blockOf(prompt, GAME_ENGINE_BLOCK_HEADING)).toMatch(/wait for their answer/);
    // A ready engine is neither questioned nor flagged.
    const ready = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, engineProfile: { ...godot, tools: [{ id: 'godot', resolved: true }] } }), GAME_PLAN_BLOCK_HEADING);
    expect(ready).toMatch(/already chosen: Godot, and it is ready here\. Do not ask which engine again/);
    expect(ready).not.toMatch(/not found on this computer/);
  });

  // 2026-12-24: a user was sent to Settings → Game engines for pnpm. That page has Godot, Unity and Cocos Creator only.
  it('sends the user to the path setting only for an engine that has one', () => {
    const promptMissing = (engine: EngineProfile['engine'], ...ids: string[]) => {
      const prompt = composeOpenPixoGamePrompt({ gamePlan: planning, engineProfile: { ...phaser, engine, tools: ids.map(id => ({ id, resolved: false })) } });
      return [blockOf(prompt, GAME_PLAN_BLOCK_HEADING), blockOf(prompt, GAME_ENGINE_BLOCK_HEADING)];
    };
    for (const text of [...promptMissing('godot', 'godot'), ...promptMissing('unity', 'unity'), ...promptMissing('cocos-creator', 'cocosCreator')]) {
      expect(text).toMatch(/Settings → Game engines/);
    }
    for (const text of [...promptMissing('phaser', 'npm'), ...promptMissing('bevy', 'cargo')]) {
      expect(text).toMatch(/not found on this/i);
      expect(text).not.toMatch(/Settings → Game engines|path in Settings/);
      expect(text).toMatch(/restart OpenPixo/);
    }
  });

  it('names the approve button and says the agent cannot approve', () => {
    expect(block).toContain(GAME_PLAN_APPROVE_LABELS.en);
    expect(block).toContain(GAME_PLAN_APPROVE_LABELS['zh-CN']);
    expect(block).toMatch(/only the user's approval/i);
    expect(block).toMatch(/cannot approve/i);
  });

  it('has the written plan estimate the art, and keeps plan approval separate from the budget', () => {
    expect(block).toMatch(/List the art to be made/);
    expect(block).toMatch(/how many images that is and what it costs/);
    expect(block).toContain(`about ${ART_BUDGET_ESTIMATE_CREDITS.image} credits a new image`);
    expect(block).toMatch(/art budget line above the message box.*approving the game plan itself does not spend credits and you cannot set the budget/);
  });

  it('limits autonomous art to after approval', () => {
    expect(block).toMatch(/The media rule about making art applies only after approval; before it, make only the style samples/);
  });

  it('writes a short plan of build stages, each with what the user can try and the art it needs', () => {
    expect(block).toMatch(/3 to 6 build stages \(阶段\)/);
    expect(block).toMatch(/stage 1 is the smallest playable version of the core loop/);
    expect(block).toMatch(/what the user will be able to try at its end, which screens it adds and which art it needs/);
    expect(block).toMatch(/in the user's language and plain words/);
    // The app compares this number after every turn, so more pictures wait for the user's yes.
    expect(block).toContain('When a stage needs pictures, end its text with their number on a line of its own, "Pictures: 8" or "图片：8"');
  });

  // The whole line became the stage's title, repeated at the top of every building reply.
  // 堕天, 2026-12-29: "4 to 8 weeks for one full-time developer" for a stage that was built in about an hour.
  it('answers how long it takes with its own time, not a human team\'s weeks', () => {
    const plan = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning }), GAME_PLAN_BLOCK_HEADING);
    expect(plan).toContain('give your own time: a stage is one sitting');
    expect(plan).toContain('Never answer with the weeks or months people would need.');
  });

  it('has each stage open with a short name and hold the rest below it', () => {
    expect(block).toContain('Open each stage with a plain line of its own, "Stage 1: <short name>" or "阶段 1：<短名字>", numbered consecutively');
    expect(block).toMatch(/Write the rest of the stage below that line: what to try, its screens, its art and its "Pictures:" or "图片：" line/);
    expect(block).toMatch(/Start whatever follows the last stage, such as the art list, with a heading \("## Art", "## 美术"\), or it counts as part of that stage/);
    expect(block).not.toMatch(/Stage 1: <what to try>|可试玩的内容/);
    const written = gamePlanDocument('第 4 步 / 共 5 步：计划\n灯塔。\n\n阶段 1：过礁\n跳过一片礁石。新画面：海滩。\n图片：8\n\n## 美术\n一共八张。\n\n等待批准。')!;
    expect(written.stages).toEqual([{ id: 's1', title: '过礁', body: '跳过一片礁石。新画面：海滩。\n图片：8' }]);
    expect(written.rest).toBe('## 美术\n一共八张。');
  });

  it('shows the picture line in the form the app counts', () => {
    const [english, chinese] = /"(Pictures: \d+)" or "(图片：\d+)"/.exec(block)!.slice(1);
    expect([english, chinese].map(body => gameStagePictures({ body: `A tree and an owl.\n\n${body}` }))).toEqual([8, 8]);
  });

  it('aims the plan well under 8,000 characters and states the hard limit the host enforces', () => {
    expect(GAME_PLAN_RECORD_MAX_CHARS).toBe(16000);
    expect(block).toContain('Aim for well under 8,000 characters: the user reads the whole plan before approving.');
    expect(block).toContain('A step 4 reply over 16,000 characters cannot be approved.');
    expect(block).not.toContain('at most 8000 characters');
  });

  // 暗影锻炉 run, 2026-12-06: screens built without a picture to match came out as webpages.
  it('gives every screen beyond the style reference its own layout before it is built', () => {
    expect(block).toMatch(/Every screen the style reference does not show .* gets its own layout image before it is built; count those images in the art/);
    const textOnly = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' }, streamFormat: 'plain' }), GAME_PLAN_BLOCK_HEADING);
    expect(textOnly).toContain('what the player needs to see first, where the controls and supporting information sit');
    expect(textOnly).not.toContain('well-known games');
    expect(textOnly).not.toMatch(/place in the game/);
    expect(textOnly).not.toMatch(/layout image/);
  });

  it('follows these steps even when the app\'s kickoff message names a shorter route', () => {
    expect(block).toMatch(/When it calls the setup answers decided, confirm them briefly instead of asking them again/);
    expect(block).toMatch(/when it names a shorter route .*still follow these steps/);
  });

  it('says the run is read-only and drops the build-time blocks', () => {
    expect(prompt).toMatch(/read-only/);
    expect(prompt).not.toContain('wait for the user to request execution');
    expect(prompt).not.toContain(GAME_VERIFICATION_BLOCK_HEADING);
    expect(composeOpenPixoGamePrompt({ gamePlan: planning, recipes: [{ id: 'openpixo/r', title: 'R', surface: 'image', verified: true }] }))
      .not.toContain(GAME_RECIPES_BLOCK_HEADING);
  });

  it('no longer forbids a discovery conversation anywhere', () => {
    expect(prompt).not.toMatch(/Do not start a design brief/);
    expect(prompt).not.toMatch(/discovery interview/);
    expect(QUESTION_FORM_CONTRACT).toMatch(/planning a new game/);
  });

  it('does not ask for the engine when the template already decided it', () => {
    const decided = composeOpenPixoGamePrompt({ gamePlan: planning, engineProfile: phaser });
    const engineStep = blockOf(decided, GAME_PLAN_BLOCK_HEADING);
    expect(engineStep).toMatch(/already chosen/);
    expect(engineStep).not.toContain('`godot4-2d`');
    expect(decided).toContain(GAME_ENGINE_BLOCK_HEADING);
  });

  it('does not ask a new project to inspect for an engine it has not chosen', () => {
    expect(prompt).not.toContain(GAME_ENGINE_BLOCK_HEADING);
  });

  it('keeps the setup answers as facts ahead of the plan', () => {
    const withSetup = composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { genre: 'platformer' } });
    expect(withSetup.indexOf(GAME_SETUP_BLOCK_HEADING)).toBeLessThan(withSetup.indexOf(GAME_PLAN_BLOCK_HEADING));
  });

  it('keeps a text-only provider on the conversation, with no tool commands', () => {
    const plain = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, streamFormat: 'plain' }), GAME_PLAN_BLOCK_HEADING);
    expect(plain).toContain('**Gameplay');
    expect(plain).not.toContain('media generate');
    expect(plain).not.toContain('pixo');
  });

  it('does not ask where the game is sold, and leaves Steam out of planning', () => {
    expect(block).toMatch(/Do not ask where the game will be sold/);
    expect(block).not.toContain('Steam');
  });
});

describe('the view and gameplay systems travel from setup through approval', () => {
  const options: GameEngineOption[] = [
    { ...engineOptions[0]!, templates: [
      { id: 'flat', name: 'Arena', genres: ['roguelike'], perspectives: ['top-down-2d'] },
      { id: 'auto', name: 'Passive arena', genres: ['roguelike'], perspectives: ['isometric-2d'], architecture: { combat: 'auto' } },
      { id: 'vault', name: 'Vault', genres: ['action-rpg', 'roguelike'], perspectives: ['isometric-2d'],
        architecture: { world: 'rooms', combat: 'active', progression: 'loot' } },
      { id: 'plain', name: '2D', perspectives: ['isometric-2d', 'top-down-2d'] },
    ] },
    { ...engineOptions[1]!, templates: [{ id: 'depth', name: '3D', perspectives: ['isometric-3d'] }] },
  ];
  const setup = { genre: 'roguelike', perspective: 'isometric-2d',
    architecture: { world: 'rooms', combat: 'active', progression: 'loot' } } as const;

  it.each(['planning', 'approved'] as const)('only offers matching kits and plain starters while %s', status => {
    const prompt = composeOpenPixoGamePrompt({ gamePlan: { status, engineOptions: options }, gameSetup: setup });
    const facts = blockOf(prompt, GAME_SETUP_BLOCK_HEADING);
    expect(facts).toContain('Perspective: 2D isometric');
    expect(facts).toContain('World: connected rooms');
    expect(facts).toContain('Combat: active');
    expect(facts).toContain('Progression: loot');
    const plan = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
    expect(plan).toContain('`vault`');
    expect(plan).toContain('`plain`');
    expect(plan).not.toMatch(/`(?:flat|auto|depth)`/);
    if (status === 'planning') {
      expect(facts).toContain('first minute');
      expect(facts).toContain('camera angle');
      expect(facts).not.toContain('inverse projection');
    } else {
      expect(facts).toContain('world coordinates');
      expect(facts).toContain('inverse projection');
      expect(facts).toContain('real input');
      expect(facts).toContain('equip');
    }
  });

  it('matches saved genre names and distinguishes kit capabilities from the user’s answers', () => {
    const kits: GameEngineOption[] = [{ ...engineOptions[0]!, templates: [
      { id: 'swarm', name: 'Swarm', genres: ['survivors'], perspectives: ['top-down-2d'], architecture: { combat: 'auto' } },
      ...options[0]!.templates,
    ] }];
    const gamePlan = { status: 'approved', engineOptions: kits } as const;
    const prompt = composeOpenPixoGamePrompt({ gamePlan, gameSetup: { genre: 'survivors-like (bullet heaven)' } });
    expect(blockOf(prompt, GAME_SETUP_BLOCK_HEADING)).not.toContain('Combat:');
    const plan = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
    expect(plan).toContain('`swarm` (Swarm, a kit for survivors games, 2D top-down, Combat: automatic)');
    expect(plan).not.toMatch(/`(?:flat|auto|vault)`/);
    const arpg = blockOf(composeOpenPixoGamePrompt({ gamePlan, gameSetup: { genre: 'action RPG' } }), GAME_PLAN_BLOCK_HEADING);
    expect(arpg).toContain('`vault`');
    expect(arpg).not.toContain('`swarm`');
    expect(kits[0]!.templates).toHaveLength(5);
  });

  it('keeps a quick 3D project off 2D defaults, including when its only matching engine is missing', () => {
    const gameSetup = { scope: 'quick', perspective: 'isometric-3d' } as const;
    const prompt = composeOpenPixoGamePrompt({ gamePlan: { ...planning, engineOptions: options }, gameSetup });
    expect(blockOf(prompt, GAME_SETUP_BLOCK_HEADING)).toContain('Perspective: 3D isometric');
    const plan = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
    expect(plan).toContain('`depth`');
    expect(plan).toMatch(/Godot.*not found on this machine/);
    expect(plan).not.toMatch(/Phaser|\b2D games\b/);
    const build = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, gameSetup }), GAME_SETUP_BLOCK_HEADING);
    expect(build).toContain('camera ray');
    expect(build).not.toMatch(/inverse projection|equip/);
  });

  it.each(['planning', 'approved'] as const)('excludes legacy 2D starters from 3D projects while %s', status => {
    const gameSetup = { scope: 'quick', perspective: 'isometric-3d' } as const;
    const plan = blockOf(composeOpenPixoGamePrompt({ gamePlan: { ...planning, status }, gameSetup }), GAME_PLAN_BLOCK_HEADING);
    expect(plan).not.toMatch(/preselect Phaser|phaser3-vite|godot4-2d/);
    expect(plan).toMatch(/no compatible starter/i);
  });

  it.each(['isometric-2d', 'isometric-3d'] as const)('supports %s board selection without assuming a walking character or combat', perspective => {
    const gameSetup = { perspective, architecture: { world: 'board', combat: 'none' } } as const;
    const facts = blockOf(composeOpenPixoGamePrompt({ gameSetup }), GAME_SETUP_BLOCK_HEADING);
    expect(facts).toContain(perspective === 'isometric-3d' ? 'camera ray' : 'inverse projection');
    expect(facts).toContain('select');
    expect(facts).not.toMatch(/walkable|foot position|reach a visible target|equip|trigger an action/);
  });

  it('reports incompatible starters separately from an absent catalogue and avoids a silent fallback', () => {
    const gameSetup = { perspective: 'first-person-3d' } as const;
    for (const status of ['planning', 'approved'] as const) {
      const prompt = composeOpenPixoGamePrompt({ gamePlan: { status, engineOptions: options }, gameSetup });
      const plan = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
      expect(plan).toMatch(/no compatible starter/i);
      expect(plan).not.toMatch(/game scaffold|could not list engines|preselect Phaser/);
    }
  });

  it('leaves unselected systems open, respects non-combat games and keeps text-only runs honest', () => {
    const setupOnly = blockOf(composeOpenPixoGamePrompt({ gameSetup: { architecture: { combat: 'none' } } }), GAME_SETUP_BLOCK_HEADING);
    expect(setupOnly).toContain('Combat: none');
    expect(setupOnly).not.toMatch(/World:|Progression:|Perspective:/);
    const textOnly = blockOf(composeOpenPixoGamePrompt({ streamFormat: 'plain', gameSetup: setup }), GAME_SETUP_BLOCK_HEADING);
    expect(textOnly).toContain('Progression: loot');
    expect(textOnly).not.toMatch(/real input|game playtest/);
  });
});

// Three newcomer builds on 1.1.2 (2026-12-23): no approved plan named a title screen, controls,
// pause or volume, so no stage built them, and two finished games could be won while ignoring
// the idea they were about (camouflage never used, neighbours never considered).
describe('a finished game has its finishing parts and needs its own idea', () => {
  const planBlock = (input: Parameters<typeof composeOpenPixoGamePrompt>[0]) => blockOf(composeOpenPixoGamePrompt(input), GAME_PLAN_BLOCK_HEADING);
  const between = (block: string, from: string, to: string) => block.slice(block.indexOf(from), block.indexOf(to));

  it.each([
    ['any size', {}],
    ['quick', { gameSetup: { scope: 'quick' as const } }],
    ['text only', { streamFormat: 'plain' as const }],
  ])('settles what the idea asks of the player and why to play again in the gameplay step (%s)', (_name, extra) => {
    const gameplay = between(planBlock({ gamePlan: planning, ...extra }), '1. **Gameplay**', '2. **Art**');
    expect(gameplay).toMatch(/what goes wrong for a player who ignores it/);
    expect(gameplay).toMatch(/why play again/i);
    expect(gameplay).toMatch(/from a pool clearly larger than what is shown at once/);
    expect(gameplay).toMatch(/A story told once needs no reason to play again/);
    // An eight-minute build had handed out its last new thing at 4:49, and one win paid for every upgrade.
    expect(gameplay).toMatch(/what new thing arrives when, up to its last minute/);
    expect(gameplay).toMatch(/still buy after the first win/);
    // Three museum rooms had three looks and one solution: hide, run to the jewel, run to the door.
    expect(gameplay).toMatch(/In a game of levels or rooms, say what each asks of the player that the one before did not/);
  });

  it('has the written plan name the finishing parts, give each a stage and count their art', () => {
    const written = planBlock({ gamePlan: planning }).split('4. **Plan**')[1]!;
    for (const part of ['title screen', 'controls', 'pause', 'music and effects volume', 'ending', 'saved']) expect(written).toContain(part);
    expect(written).toMatch(/Put each in a stage/);
    expect(written).toMatch(/count its art/);
    expect(written).toMatch(/say so in the plan/);
  });

  // The gecko build drew 14 pose and prop sheets for a 3D game; none was ever on screen, and the
  // user had approved a painted picture that shapes built in code could not match.
  it('has a 3D plan say how its characters are made and count only pictures the player sees', () => {
    const three: EngineProfile = { ...phaser, engine: 'threejs' };
    for (const input of [{ engineProfile: three }, { gameSetup: { perspective: 'top-down-3d' as const } }]) {
      const written = planBlock({ gamePlan: planning, ...input }).split('4. **Plan**')[1]!;
      expect(written).toMatch(/how its characters and props are made/);
      expect(written).toMatch(/look simpler than the sample, so tell the user/);
      expect(written).toMatch(/Count only pictures the player will see/);
    }
    for (const input of [{}, { engineProfile: phaser }, { engineProfile: three, gameSetup: { perspective: 'hd-2d' as const } }]) {
      expect(planBlock({ gamePlan: planning, ...input })).not.toMatch(/how its characters and props are made/);
    }
  });

  it('builds them in the last stage, and asks first when the approved plan names none', () => {
    const build = planBlock({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: place a tenant' } });
    expect(build).toMatch(/In the last stage, build the finishing parts the plan lists/);
    expect(build).toMatch(/When the plan names none, .* ask .* whether to add them/);
  });

  // Four finished games (2026-12-25) still had the starter's README.md, with "Phaser views" and "Ember Ridge".
  it('has the last stage make README.md about the game', () => {
    const approved = { status: 'approved' as const, approvedPlan: 'Stage 1: place a tenant' };
    expect(planBlock({ gamePlan: approved })).toMatch(/In the last stage, also rewrite `README\.md` for this game .*controls, how to start it.*keeping only the starter notes that still apply/);
    expect(planBlock({ gamePlan: approved, streamFormat: 'plain' })).not.toMatch(/rewrite `README/);
  });

  it('says where a promised length comes from, and measures it before the last stage is complete', () => {
    // Three finished games (2026-12-25) promised 40, 20 and 25 minutes in their plans. Played through, the first took
    // 21 seconds, the second 87 and the third about 12 minutes. Every report called them complete without a word about it.
    const plan = planBlock({ gamePlan: planning });
    expect(plan).toMatch(/How long it lasts: .* where the minutes come from, in numbers/);
    expect(plan).toMatch(/each stage says how much of that length it adds/);
    const build = planBlock({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: place a tenant' } });
    expect(build).toMatch(/Measure how long it lasts: .* beside the length the plan or the user named/);
    expect(build).toMatch(/Do this already in the stage that lays out the whole world or all the rounds/);
    expect(build).toMatch(/Under half of the promised length, the game is not finished/);
    // Asked for longer runs, an agent raised health and damage: a sensible first try died after ten seconds.
    expect(build).toMatch(/Never stretch it with .* tougher enemies alone, and keep the opening easy/);
    expect(build).toMatch(/Give both numbers in your reply/);
    const textOnly = planBlock({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: place a tenant' }, streamFormat: 'plain' });
    expect(textOnly).toMatch(/how many minutes .* beside the length the plan names/);
  });

  it('starts every new game with a new shuffle when runs are meant to differ', () => {
    // Koi Night dealt the same eight cards each time it was opened: the seed of the agent's own balance test.
    const build = planBlock({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: place a tenant' } });
    expect(build).toMatch(/every game a player starts takes a new random seed/);
    expect(build).toMatch(/`\?seed=7`/);
    expect(build).toMatch(/Start it twice from the title and compare/);
  });

  it('plays the whole game and checks that ignoring its idea loses before the last stage is complete', () => {
    const build = planBlock({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: place a tenant' } });
    expect(build).toMatch(/from the title to an ending and into a second game/);
    // Playtests used to end after 30 seconds, so nobody saw that standing still reached minute eight.
    expect(build).toMatch(/play one whole round at its planned length as three different players: one who only confirms menus, one who makes sensible moves but ignores the rule the game is about .*, and one who uses it/);
    expect(build).toMatch(/`game playtest --fast --player`/);
    expect(build).toMatch(/The first two have to lose or do clearly worse/);
    expect(build).toMatch(/something new has to arrive until close to the end/);
    expect(build).toMatch(/rules-only simulation/);
    // The plan said "you touch a blue painting, turn blue". The gecko stayed turquoise and the screen said HIDDEN.
    expect(build).toMatch(/Read the plan's one minute of play beside your frames: .* has to show on screen/);
    // Verification allows 60 to 90 seconds of looking at pictures; that would end this check halfway.
    expect(build).toMatch(/This last check is worth several minutes: the 60 to 90 seconds in Verification are for one changed screen/);
    // Both builds stopped after about 35 minutes of a 2 to 4 hour size, with still characters and bare walls.
    // Asked for "the three weakest things", both rebuilt games named layout slips. Their characters stood
    // still, one made the player watch 88 seconds a run, and mouse players never saw two of three rules.
    expect(build).toMatch(/once with the mouse alone and once with the keys alone when it takes both/);
    expect(build).toMatch(/Slips against a layout image are fixed before this and do not count/);
    for (const question of ['what moves while the player does nothing', 'only watch', 'can be skipped', 'that the first did not', 'small or silent']) expect(build).toContain(question);
    expect(build).toMatch(/Fix the two weakest answers in this stage/);
    const textOnly = planBlock({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: place a tenant' }, streamFormat: 'plain' });
    expect(textOnly).not.toMatch(/two weakest answers|mouse alone|beside your frames/);
    expect(textOnly).toMatch(/In the last stage, build the finishing parts the plan lists/);
    expect(textOnly).not.toMatch(/--fast/);
    expect(textOnly).toMatch(/a player who ignores the rule the game is about would lose/);
  });
});

it('requires an inventory before art, a single playable screen and a bounded comparison', () => {
  const prompt = composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, engineProfile: phaser });
  expect(prompt).toContain('src/visuals.json');
  expect(prompt).toContain('one playable screen');
  expect(prompt).toContain('90 seconds');
  expect(prompt).toContain('one comparison');
  expect(prompt).toContain('visual sign-off');
});

// 毒茶 run D3 (2026-12-17): on Antigravity, which cannot load the host planning tool,
// step 2 was told to make samples with `pixo_plan`, found no such tool and confirmed
// the look in words, so a user with no pictures of their own approved a plan unseen.
describe('a runtime without the host planning tool makes the style samples first thing after approval', () => {
  const prompt = composeOpenPixoGamePrompt({ gamePlan: planning, planTool: false });
  const block = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
  const art = block.slice(block.indexOf('2. **Art**'), block.indexOf('3. **Engine and tech**'));
  const written = block.slice(block.indexOf('4. **Plan**'));

  it('promises no tool the run lacks', () => {
    expect(prompt).not.toContain('pixo_plan');
    expect(prompt).not.toContain('action: "concept"');
    expect(prompt).not.toContain('styleReference');
    expect(prompt).not.toContain('<art-request');
    expect(prompt).not.toMatch(/only images can be made/);
    expect(blockOf(prompt, GAME_MEDIA_CONTRACT_HEADING)).toMatch(/no image tool/);
    const review = composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', approvedPlan: '阶段 1：跳跃' }, sessionMode: 'plan', planTool: false });
    expect(review).not.toContain('pixo_plan');
  });

  it('says plainly that the samples come right after approval, then settles the look in words', () => {
    expect(art).toMatch(/no image tool/);
    expect(art).toMatch(/Say so plainly/);
    expect(art).toMatch(/right after they approve the plan, stage 1 begins by making 2 or 3 style samples/);
    expect(art).toMatch(/before any other art or screen/);
    expect(art).toMatch(/describe 2 or 3 candidate looks .* in words, using concrete differences in rendering, lighting and composition/);
    expect(art).toContain('`pixel-16-bit`');
    expect(art).toMatch(/never impose a style's own palette/);
    const quick = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { scope: 'quick' }, planTool: false }), GAME_PLAN_BLOCK_HEADING);
    expect(quick).toMatch(/stage 1 begins by making 2 style samples/);
  });

  it('opens stage 1 of the written plan with the samples and counts them in the art', () => {
    expect(written).toMatch(/Stage 1 opens with the style samples: its text says first that it makes/);
    expect(written).toMatch(/（先出 \d 张画风样图供你挑选，再……）|\(先出 \d 张画风样图供你挑选，再……\)/);
    expect(written).not.toMatch(/its line says first|阶段 1：先出/);
    expect(written).toMatch(/count them in the art/);
    expect(written).not.toMatch(/style reference image by its path/);
    expect(block).toMatch(/Omit that line when samples were skipped/);
  });

  it('builds stage 1 from the samples once the plan defers them, waiting for the user to pick one', () => {
    const building = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    expect(building).toMatch(/If the plan defers the style samples to stage 1/);
    expect(building).toMatch(/end the turn with a <question-form> asking the user to pick one/);
    expect(building).toContain('style reference "$PIXO_PROJECT_ID" <path>');
  });

  it('keeps runtimes that have the tool on the samples before approval', () => {
    const withTool = composeOpenPixoGamePrompt({ gamePlan: planning, planTool: true });
    expect(withTool).toBe(composeOpenPixoGamePrompt({ gamePlan: planning }));
    expect(withTool).toContain('action: "concept"');
    expect(withTool).not.toMatch(/Stage 1 opens with the style samples/);
  });

  // 2026-12-23: every read-only turn was told to use only the skill text it was given, and since 1.1.0
  // that was none, while the art step told it to follow the `game-key-image` skill.
  it('opens skill files through the planning tool where there is one', () => {
    const review = { gamePlan: { status: 'approved' as const, approvedPlan: '阶段 1：跳跃' }, sessionMode: 'plan' as const };
    for (const turn of [{ gamePlan: planning }, review]) {
      const withTool = composeOpenPixoGamePrompt({ ...turn, planTool: true });
      expect(withTool).toContain('Open skill files only with the `pixo_plan` tool’s `read` action');
      expect(withTool).not.toContain('Use only skill text provided in this turn');
      expect(composeOpenPixoGamePrompt({ ...turn, planTool: false })).toContain('Use only skill text provided in this turn');
    }
    expect(composeOpenPixoGamePrompt({ gamePlan: planning, streamFormat: 'plain' })).not.toMatch(/skill files|skill text/);
  });
});

describe('a quick game keeps every step, each one short', () => {
  const quick = (extra: Parameters<typeof composeOpenPixoGamePrompt>[0] = {}) => blockOf(
    composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { genre: 'puzzle', scope: 'quick' }, ...extra }), GAME_PLAN_BLOCK_HEADING);

  it('walks the same steps, short, with two samples and three stages, still confirming each', () => {
    const block = quick();
    for (const step of ['Gameplay', 'Art', 'Engine and tech', 'Plan']) expect(block).toContain(`**${step}**`);
    expect(block).toMatch(/Keep every step short/);
    expect(block).toMatch(/still confirm each step with the user/);
    expect(block).toMatch(/shareable as a link/);
    expect(block).toMatch(/Make 2 small style samples/);
    expect(block).toMatch(/Then 3 build stages/);
    expect(block).toContain(GAME_PLAN_APPROVE_LABELS.en);
    expect(block).toMatch(/cannot approve for them/);
    // The one-round shortcut is gone (owner decision 2026-11-10).
    expect(block).not.toMatch(/one short round/);
    expect(block).not.toMatch(/3 to 5 lines/);
  });

  it('preselects Phaser and still allows Godot, with its install note', () => {
    const block = quick();
    expect(block).toMatch(/preselect Phaser/);
    expect(block).toMatch(/Godot is fine when the user asks for it.*installing first.*desktop games/);
    expect(block).toContain('`phaser3-vite`');
    expect(block).toMatch(/Godot.*not found on this machine/);
  });

  it('confirms an engine the starter already chose in one sentence', () => {
    expect(quick({ engineProfile: phaser })).toMatch(/already chosen: Phaser, and it is ready here\. Do not ask which engine again: confirm it in one sentence/);
  });

  it("treats the stage count as advice the user's own number replaces", () => {
    for (const scope of ['quick', 'crafted'] as const) {
      const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { genre: 'puzzle', scope } }), GAME_PLAN_BLOCK_HEADING);
      expect(block).toContain(`When the user asks for another number of stages, plan exactly that many, up to ${GAME_STAGE_MAX}.`);
    }
  });

  it('keeps crafted and long games on the full walk', () => {
    for (const scope of ['crafted', 'long'] as const) {
      const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { genre: 'puzzle', scope } }), GAME_PLAN_BLOCK_HEADING);
      expect(block).toMatch(/3 to 6 build stages/);
      expect(block).not.toMatch(/Keep every step short/);
    }
  });
});

describe('after approval, and for games that already exist', () => {
  it('builds the approved plan one stage per turn, starting from a starter', () => {
    const prompt = composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions } });
    const block = blockOf(prompt, GAME_PLAN_BLOCK_HEADING);
    expect(block).toMatch(/approved/);
    expect(block).toMatch(/Do not run the planning conversation again/);
    expect(block).toContain('game scaffold --template');
    expect(block).toContain('`phaser3-vite`');
    expect(block).toMatch(/approved engine is not on this machine, do not scaffold or build around it/);
    expect(prompt).toContain(GAME_VERIFICATION_BLOCK_HEADING);
    expect(prompt).not.toMatch(/\*\*Gameplay/);
    // The rule this replaces (owner decision 2026-11-10).
    expect(block).not.toMatch(/Build what it says/);
    // A starter's README maps what is already built.
    expect(block).toMatch(/README\.md at its root, read it before your first change/);
  });

  it('labels a genre kit among the starters and says to begin from it when it fits', () => {
    const withKit: GameEngineOption[] = [engineOptions[0]!, { ...engineOptions[1]!, available: true, missingTools: [],
      templates: [{ id: 'godot4-2d', name: 'Godot 4 · 2D' }, { id: 'godot4-story', name: 'Godot 4 story kit · 2D', genres: ['visual-novel'] }] }];
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions: withKit } }), GAME_PLAN_BLOCK_HEADING);
    expect(block).toContain('`godot4-story` (Godot 4 story kit · 2D, a kit for visual novel games)');
    expect(block).toContain('`godot4-2d` (Godot 4 · 2D)');
    expect(block).toMatch(/When a starter is a kit for the approved game's genre, begin from it/);
  });

  it('says how to make a Unity project, which has no starter, in a subfolder with the Unity CLI', () => {
    const unity: GameEngineOption = { engine: 'unity', name: 'Unity', templates: [], available: true, missingTools: [] };
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions: [...engineOptions, unity] } }), GAME_PLAN_BLOCK_HEADING);
    expect(block).toContain('Unity: no OpenPixo starter; ready on this machine.');
    // The CLI refuses an existing folder, so the project goes in a new subfolder that engine detection finds.
    expect(block).toContain('`unity projects create <Name> --path . --no-cloud --with-pipeline --template <template> --non-interactive --json`');
    expect(block).toContain('`com.unity.template.universal-2d`');
    expect(block).toContain('`com.unity.template.urp-blank`');
    expect(block).toMatch(/Exit code 198 or a license error means the user has to sign in to Unity Hub/);
    expect(block).toContain('game verify --steps check --json');
    // The CLI passes the Unity account's access token to the Editor, which logs it.
    expect(block).toMatch(/do not use `unity run`, `unity build` or `unity test`/);

    const withoutUnity = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions } }), GAME_PLAN_BLOCK_HEADING);
    expect(withoutUnity).not.toContain('unity projects create');
    const unityProject: EngineProfile = { ...phaser, engine: 'unity', evidence: ['Game/ProjectSettings/ProjectVersion.txt'], languages: ['C#'] };
    const built = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions: [unity] }, engineProfile: unityProject }), GAME_PLAN_BLOCK_HEADING);
    expect(built).not.toContain('unity projects create');
  });

  it('labels each stage, builds only it, says how to try it and waits for the user', () => {
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, engineProfile: phaser }), GAME_PLAN_BLOCK_HEADING);
    expect(block).toContain('"阶段 1 / 共 4：能玩的最小版本" / "Stage 1 of 4: the smallest playable version"');
    expect(block).toMatch(/Take the current stage from your last stage label in this conversation\./);
    expect(block).toMatch(/A conversation the user opened for the next stage starts with their message naming it: build that stage/);
    expect(block).toMatch(/Otherwise the first build turn is stage 1/);
    expect(block).toMatch(/Build only the current stage\. Then run it and playtest its loop with real input as Verification defines it, and say what you tried and what happened/);
    expect(block).toMatch(/exactly how to try it/);
    expect(block).toMatch(/End the turn with a <question-form>: go on to the next stage \(name it\), or what to change first/);
    expect(block).toMatch(/Never start the next stage until the user says so/);
  });

  it('relies on skills for engine facts and leaves this game\'s numbers and look to the plan', () => {
    // 2026-12-22: 暗影锻炉's only camera shake was the feel skill's sample value.
    const build = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    const rule = build.split('\n').find(line => line.startsWith('- Before writing your first scene'));
    expect(rule).toContain('read the matching skill');
    expect(rule).toMatch(/numbers, colours, layouts and sample code are examples/);
    expect(rule).toMatch(/approved plan, the style reference/);
    expect(rule).not.toMatch(/follow its code patterns/);
  });

  it('makes each new screen\'s layout image before its code and checks the screen beside it', () => {
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    expect(block).toMatch(/Before you write a screen the style reference does not show .*make its layout image from the style reference with this stage's art \(the `game-key-image` skill, step 6\)/);
    expect(block).toMatch(/game verify --screenshot --compare <image>`, and name each screen's image in the project notes/);
    expect(block).toContain('real screenshot of the agreed state');
    expect(block).toContain('floating panels over the dimmed game scene');
    expect(block).not.toMatch(/place in the game's world/);
  });

  // 弹弓小巫师 run, 2026-12-26: twelve screens were given as pictures and four were ever compared.
  it('matches each picture to a screen in the plan, and has every one of them compared close up', () => {
    const planning = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' } }), GAME_PLAN_BLOCK_HEADING);
    expect(planning).toMatch(/"Screen target: <screen> = <path>" or "界面目标：<界面> = <路径>"/);
    expect(planning).toMatch(/a picture without a line is not checked/);
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    expect(block).toMatch(/Compare every screen of the stage that has a "Screen target" line this way, not only the first/);
    expect(block).toMatch(/open the close-ups image it names and compare the material pair by pair/);
  });

  it('lists the art it will make and waits for the user before generating it', () => {
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    expect(block).toMatch(/Before generating any art, list what you will make \(what, how many, the animation states of each character that moves, and about how many credits when it is paid from the art budget\) and wait for the user's OK/);
    // Two builds took the approved plan for this OK, and one reported 18 of 293 pictures as a saving (2026-12-28).
    expect(block).toMatch(/Approving the plan is not that OK\.[^\n]+no budget to save on: make everything the plan promises[^\n]+To make less, ask with this list/u);
    expect(block).not.toContain('already approved that exact list');
  });

  it('states the plan the host recorded at approval, or where to find it', () => {
    const recorded = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', approvedPlan: '阶段 1：跳跃\n阶段 2：敌人' } }), GAME_PLAN_BLOCK_HEADING);
    expect(recorded).toContain('<approved-plan>\n阶段 1：跳跃\n阶段 2：敌人\n</approved-plan>');
    expect(recorded).toMatch(/changes the user asked for in chat since then win over it/);
    const older = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } }), GAME_PLAN_BLOCK_HEADING);
    expect(older).not.toContain('<approved-plan>');
    expect(older).toMatch(/it is your last message before their approval/);
  });

  it('stops pointing at a starter once the project has an engine', () => {
    const block = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions }, engineProfile: phaser }), GAME_PLAN_BLOCK_HEADING);
    expect(block).not.toContain('game scaffold');
  });

  it('leaves an imported game on ordinary work, with no plan block', () => {
    const prompt = composeOpenPixoGamePrompt({ engineProfile: phaser });
    expect(prompt).not.toContain(GAME_PLAN_BLOCK_HEADING);
    expect(prompt).toMatch(/reasonable assumptions/);
  });

  it('reads pending state from project metadata only', () => {
    expect(gamePlanIsPending({ gamePlan: { status: 'planning', startedAt: 1 } })).toBe(true);
    expect(gamePlanIsPending({ gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2 } })).toBe(false);
    expect(gamePlanIsPending({})).toBe(false);
    expect(gamePlanIsPending(null)).toBe(false);
  });
});

describe('an approved plan kept as a file in the project', () => {
  const approvedPlan = renderGamePlanText({ ...orchard(), stages: orchard().stages.map((stage, i) => i ? stage : { ...stage, built: 'The basket is a hat.' }) });
  const unity: EngineProfile = { ...phaser, engine: 'unity', evidence: ['Game/ProjectSettings/ProjectVersion.txt'], languages: ['C#'] };
  /** The plan has headings of its own, so its block ends where the next one starts. */
  const build = (input: Parameters<typeof composeOpenPixoGamePrompt>[0] = {}, planFile = true) => {
    const prompt = composeOpenPixoGamePrompt({ engineProfile: phaser, gamePlan: { status: 'approved', approvedPlan, planFile }, ...input });
    return prompt.slice(prompt.indexOf(GAME_PLAN_BLOCK_HEADING), prompt.indexOf(GAME_SHAPE_BLOCK_HEADING));
  };
  const rule = (block: string, start: string) => block.split('\n').find(line => line.startsWith(start)) ?? '';

  it('gives the plan as text with the rules for its file, and one answer to which version wins', () => {
    const block = build();
    expect(block).toContain(`<approved-plan>\n${approvedPlan}\n</approved-plan>`);
    expect(block).toContain('Built: The basket is a hat.');
    expect(block).not.toMatch(/<!-- s1 -->|openpixo:plan/);
    for (const line of renderGamePlanFileRules()) expect(block).toContain(line);
    // The words for a plan that only lives in the chat would contradict the file.
    expect(block).not.toMatch(/changes the user asked for in chat since then win over it/);
    expect(block).not.toMatch(/The host recorded it when they approved/);
    expect(block).toContain('Change the plan only as described above. Do not run the planning conversation again.');
  });

  it('takes the stage and its label from the turn\'s note, not from the conversation', () => {
    const label = rule(build(), '- Start every build reply with the stage label');
    expect(label).toContain('The "Game plan" note of the turn gives the stage and its label: use that label word for word');
    // All stages are finished, a finished one is only fixed, or another chat builds.
    expect(label).toContain('When the note gives no label, write none.');
    expect(label).toContain('The `Built:` lines in the plan say what the earlier stages really hold');
    expect(label).not.toMatch(/last stage label in this conversation|starts with their message naming it|Otherwise the first build turn is stage 1/);
  });

  it('asks for the note on how a stage came out before the completion line', () => {
    const complete = rule(build(), '- Only after a passing input replay in this turn');
    expect(complete).toContain(`and with the stage's \`Built:\` line in \`${GAME_PLAN_FILE}\`, write the exact line "Stage complete." or "阶段完成。"`);
  });

  it('leaves the check to the user in an engine the app cannot play, with and without a plan file', () => {
    for (const planFile of [true, false]) {
      const block = build({ engineProfile: unity }, planFile);
      const complete = rule(block, '- Only after building and running it as far as this engine allows');
      expect(complete).toMatch(/it has no `[^`]*game playtest`: the user's own try is the check, so say so and tell them exactly what to try/);
      expect(complete.includes(GAME_PLAN_FILE)).toBe(planFile);
      expect(block).not.toContain('Only after a passing input replay');
    }
  });

  // The first building turn of a Unity game starts in an empty folder, so the engine is not known yet.
  it('allows for an engine the app cannot play while the game has none', () => {
    for (const planFile of [true, false]) {
      const complete = rule(build({ engineProfile: null }, planFile), '- Only after a passing input replay in this turn and all required comparisons');
      expect(complete).toMatch(/\(an engine without `[^`]*game playtest`, such as Unity: only after building and running it as far as it allows here; the user's own try is the check, so say so and tell them exactly what to try\)/);
      expect(complete).toContain('write the exact line "Stage complete."');
      expect(complete.includes(GAME_PLAN_FILE)).toBe(planFile);
    }
    expect(rule(build(), '- Only after')).not.toContain('Unity');
    expect(rule(build({ engineProfile: null, streamFormat: 'plain' }, false), '- Only after')).not.toContain('playtest');
  });

  it('keeps the words of a plan without a file', () => {
    const block = build({}, false);
    expect(block).toBe(build({ gamePlan: { status: 'approved', approvedPlan } }));
    expect(block).not.toMatch(/openpixo-plan|"Game plan" note|Built:` line/);
    expect(block).toContain('The user approved this game\'s plan. The host recorded it when they approved; changes the user asked for in chat since then win over it:');
    expect(rule(block, '- Start every build reply with the stage label')).toContain('Take the current stage from your last stage label in this conversation. A conversation the user opened for the next stage starts with their message naming it');
    expect(block).toContain('- Only after a passing input replay in this turn and all required comparisons, write the exact line "Stage complete." or "阶段完成。" immediately before the final question form.');
    expect(block).toContain('- Change the plan only when the user asks. Do not run the planning conversation again.');
  });

  it('lets a Plan mode turn change the plan and nothing else', () => {
    const review = (planFile: boolean) => composeOpenPixoGamePrompt({ engineProfile: phaser, sessionMode: 'plan', gamePlan: { status: 'approved', approvedPlan, planFile } });
    expect(review(true)).toContain('Do not run commands, write files, generate assets or start a build. A change to the plan that the user asks for is the one exception');
    expect(review(true)).toContain(`This is the file \`${GAME_PLAN_FILE}\` as it was at the start of this conversation.`);
    expect(review(true)).toContain(approvedPlan);
    // It changes the plan by the same limits, and gets none of the work that goes with a building turn.
    expect(review(true)).toContain(`</approved-plan>\n\nWhen you change the plan:\n${renderGamePlanEditRules(false).join('\n')}`);
    expect(review(true)).not.toMatch(/Build it in stages|Keeping the plan true|before the completion line/);
    const noTool = composeOpenPixoGamePrompt({ engineProfile: phaser, sessionMode: 'plan', planTool: false, gamePlan: { status: 'approved', approvedPlan, planFile: true } });
    expect(noTool).not.toContain('When you change the plan:');
    expect(review(false)).not.toMatch(/openpixo-plan|one exception/);
    expect(review(false)).toContain(`## Approved plan for reference\n\n${approvedPlan}`);
  });
});

describe('a game is a game, not a webpage', () => {
  it('keeps screen content tied to the first minute and to the affected path in existing games', () => {
    const fresh = composeOpenPixoGamePrompt({ gamePlan: planning });
    const gameplay = blockOf(fresh, GAME_PLAN_BLOCK_HEADING).split('2. **Art**')[0]!;
    expect(gameplay).toContain('`game-flow-review` is listed');
    expect(gameplay).toContain('before settling the first minute');
    expect(fresh).toContain('same player decision, information and available actions');
    for (const gamePlan of [null, { status: 'approved' as const }]) {
      const prompt = composeOpenPixoGamePrompt({ gamePlan });
      expect(prompt).toContain('read `game-flow-review` if listed');
      expect(prompt).toContain('Keep unrelated flows intact');
      expect(prompt).toContain('second valid value in isolated test data');
    }
    for (const gamePlan of [planning, null, { status: 'approved' as const }]) {
      const plain = composeOpenPixoGamePrompt({ gamePlan, streamFormat: 'plain' });
      expect(plain).toContain('information and its source, available actions');
      expect(plain).not.toContain('game-flow-review');
      expect(plain).not.toContain('well-known games');
    }
  });
  // Skills comparison, 2026-12-22: the brief asked for a crown that makes the player jump out of
  // their chair, and the build never opened the skill that covers it.
  it('names the game-feel skill for the moments a player should remember, new game or existing', () => {
    for (const gamePlan of [null, { status: 'approved' as const }]) {
      const prompt = composeOpenPixoGamePrompt({ gamePlan });
      const rule = prompt.split('\n').find(line => line.includes('`game-feel-juice`'));
      expect(rule).toContain('if listed in Project skills');
      expect(rule).toContain('`references/reward-moments.md`');
      expect(rule).toMatch(/jackpot/);
      expect(rule).toMatch(/own step/);
    }
    expect(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } })).toMatch(/Before writing your first [^.]*reward moment/);
    expect(composeOpenPixoGamePrompt({ gamePlan: planning })).not.toContain('game-feel-juice');
    for (const gamePlan of [planning, null, { status: 'approved' as const }]) {
      expect(composeOpenPixoGamePrompt({ gamePlan, streamFormat: 'plain' })).not.toContain('game-feel-juice');
    }
  });
  // Most recent games were card, merge and auto-battle games, and no skill covered their rules. A
  // skill the prompt does not name is easily missed (2026-12-22 comparison).
  it('names the turn-based rules skill before such rules are written, new game or existing', () => {
    for (const gamePlan of [null, { status: 'approved' as const }]) {
      const rule = composeOpenPixoGamePrompt({ gamePlan }).split('\n').find(line => line.includes('`turn-based-rules`'));
      expect(rule).toContain('if listed in Project skills');
      for (const kind of ['turn-based', 'card', 'merge', 'auto-battle']) expect(rule).toContain(kind);
    }
  });

  // 2026-12-22: every screenshot matched its target while a frame burst showed the merge vanishing in
  // one frame and a battle opening with a second of nothing.
  it('sends a big moment to a review in motion before its stage is called done', () => {
    for (const gamePlan of [null, { status: 'approved' as const }]) {
      const rule = composeOpenPixoGamePrompt({ gamePlan }).split('\n').find(line => line.includes('`game-feel-review`'));
      expect(rule).toContain('if listed in Project skills');
      expect(rule).toMatch(/flat/);
      expect(rule).toMatch(/before you call a stage with a fight or such a moment done/);
      // The verification rules allow one replay and an unopened overview; without this the two disagree.
      expect(rule).toMatch(/own small budget/);
      expect(rule).toMatch(/one `burst` of a routine action[^.]+their sheets opened/);
    }
  });

  it('keeps both new skills out of planning and text-only prompts', () => {
    for (const id of ['turn-based-rules', 'game-feel-review']) {
      expect(composeOpenPixoGamePrompt({ gamePlan: planning })).not.toContain(id);
      for (const gamePlan of [planning, null, { status: 'approved' as const }]) {
        expect(composeOpenPixoGamePrompt({ gamePlan, streamFormat: 'plain' })).not.toContain(id);
      }
    }
  });
  const block = blockOf(composeOpenPixoGamePrompt({}), GAME_SHAPE_BLOCK_HEADING);

  it('makes a web game the whole window, drawn as in-game scenes', () => {
    expect(block).toMatch(/whole window/);
    expect(block).toMatch(/full-viewport canvas/);
    for (const scene of ['title screen', 'level select', 'HUD', 'pause', 'credits']) expect(block).toContain(scene);
  });

  it('rules out the landing-page shape by name', () => {
    for (const part of ['landing page', 'hero section', 'marketing copy', 'page header', 'footer']) expect(block).toContain(part);
    expect(block).toMatch(/game (embedded )?in a box/);
  });

  it('rules out the webpage shape inside the canvas too', () => {
    expect(block).toMatch(/Inside the canvas a screen is a game screen, not a page: menus sit over the game's own scene \(panels over the dimmed game are fine\), never on a flat empty backdrop; no unstyled text buttons, no previous and next paging, unless the user asks for it or the game's genre draws its menus that way/);
  });

  it('keeps web-design skills away from the game, including global ones', () => {
    expect(block).toMatch(/web-design skills?/);
    expect(block).toMatch(/global/);
  });

  it('leaves desktop engines to their own conventions and honours an explicit request for a site', () => {
    expect(block).toMatch(/Desktop engines/);
    expect(block).toMatch(/explicitly asks for a website/);
  });

  // Owner report 2026-11-11: pixel games shipped small blown-up canvases with unreadable text.
  it('keeps the canvas large, zooms the world for pixel art and sets a floor for text', () => {
    expect(block).toContain(GAME_SCREEN_AND_TEXT_HEADING);
    expect(block).toContain('Never draw a small canvas and let the browser blow it up');
    expect(block).toContain('Do not set Phaser `pixelArt: true` or `antialias: false` on the whole game');
    expect(block).toContain('stretch mode `canvas_items`');
    expect(block).toMatch(/text is at least 16 px tall/);
    expect(block).toMatch(/every string must be readable/);
    const setup = composeOpenPixoGamePrompt({ gameSetup: { display: { width: 320, height: 180, scaling: 'pixel-perfect' } } });
    expect(setup).toContain('- Pixel resolution: 320x180 world pixels on screen (landscape; not the canvas size)');
    expect(setup).not.toContain('Base resolution: 320x180');
  });

  it('applies on every path, including text-only providers', () => {
    for (const input of [{ gamePlan: planning }, { gamePlan: { status: 'approved' as const } }, { streamFormat: 'plain' }]) {
      expect(composeOpenPixoGamePrompt(input)).toContain(GAME_SHAPE_BLOCK_HEADING);
    }
  });
});


describe('the user reads their own language, at their own level', () => {
  it('writes everything the user reads in Simplified Chinese on a zh-CN app until they write otherwise', () => {
    const rule = renderLanguageRule('zh-CN');
    expect(rule).toMatch(/replies, <question-form> titles, questions and options, step and stage labels, plans, stage summaries and follow-ups/);
    expect(rule).toContain('until they write in another language it is Simplified Chinese (the UI locale is "zh-CN")');
    expect(rule).toMatch(/Game setup values and tool output are English for the host's sake/);
    expect(rule).toMatch(/translate a setup value when you mention it/);
    expect(rule).toMatch(/Keep code, filenames, commands, tool names and technical identifiers exact/);
    expect(composeOpenPixoGamePrompt({ locale: 'zh-CN', gamePlan: planning })).toContain(rule);
  });

  it('tells a first-timer\'s agent to explain terms, offer examples and leave out engine jargon', () => {
    const prompt = composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: { genre: 'platformer' }, gameExperience: 'first' });
    const block = blockOf(prompt, GAME_EXPERIENCE_BLOCK_HEADING);
    expect(block).toMatch(/first time/);
    expect(block).toMatch(/explain it in a few words/);
    expect(block).toMatch(/concrete choices with a short example each/);
    expect(block).toMatch(/Do not bring up engines, frameworks, file formats or code unless/);
    expect(prompt.indexOf(GAME_SETUP_BLOCK_HEADING)).toBeLessThan(prompt.indexOf(GAME_EXPERIENCE_BLOCK_HEADING));
    expect(prompt.indexOf(GAME_EXPERIENCE_BLOCK_HEADING)).toBeLessThan(prompt.indexOf(GAME_PLAN_BLOCK_HEADING));
    expect(blockOf(prompt, GAME_PLAN_BLOCK_HEADING)).toMatch(/a sentence a beginner understands/);
  });

  it('says nothing about experience the user has not given', () => {
    expect(renderGameExperienceBlock(undefined)).toBe('');
    expect(renderGameExperienceBlock(null)).toBe('');
    expect(composeOpenPixoGamePrompt({ gamePlan: planning })).not.toContain(GAME_EXPERIENCE_BLOCK_HEADING);
    expect(renderGameExperienceBlock('experienced')).toMatch(/standard terms without explaining them/);
  });

  it('treats setup answers as starting points while planning and as requirements afterwards', () => {
    const setup = { genre: 'platformer' };
    expect(blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, gameSetup: setup }), GAME_SETUP_BLOCK_HEADING)).toMatch(/starting points to confirm with the user, not settled facts/);
    expect(blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, gameSetup: setup }), GAME_SETUP_BLOCK_HEADING)).toMatch(/Treat them as requirements/);
  });

  it('repeats the step or stage label and the language every turn, outside the stable prompt', () => {
    const planningNote = renderGamePlanTurnNote('planning', 'zh-CN');
    expect(planningNote).toMatch(/label of the step you are on/);
    expect(planningNote).toContain('in Simplified Chinese unless the user writes in another language');
    const buildingNote = renderGamePlanTurnNote('approved', 'en');
    expect(buildingNote).toMatch(/label of the stage you are on/);
    expect(buildingNote).toMatch(/build only that stage/);
    expect(buildingNote).toContain('playtest its loop with real input');
    expect(buildingNote).not.toContain('(move, win, lose)');
    expect(buildingNote).toContain('in the user\'s language');
    // Beside the "Game plan" note, which names the stage, its label and how it is checked.
    const beside = renderGamePlanTurnNote('approved', 'zh-CN', { builds: true });
    expect(beside).toMatch(/^New game, building: build at most one stage in this turn, .*tell the user how to try it, end with a <question-form>/);
    expect(beside).toContain('in Simplified Chinese unless the user writes in another language');
    expect(beside).not.toMatch(/label|playtest|real input/);
    // A summary, or a second chat beside the one that builds, gets no order to build here either.
    expect(renderGamePlanTurnNote('approved', 'zh-CN', { builds: false })).toBe('Write everything the user reads in Simplified Chinese unless the user writes in another language.');
    expect(renderGamePlanTurnNote('planning', 'zh-CN', { builds: false })).toBe(planningNote);
    expect(renderGamePlanTurnNote(undefined, 'zh-CN')).toBe('');
    // Not part of the composed (cached) prompt.
    expect(composeOpenPixoGamePrompt({ locale: 'zh-CN', gamePlan: planning })).not.toContain(planningNote);
  });

  it('recognizes the approved concept in localized and Markdown plans without accepting traversal', () => {
    expect(approvedVisualTarget('画面目标：concepts/玻璃 礁.png\nmap concept/shop.png')).toBe('concepts/玻璃 礁.png');
    expect(approvedVisualTarget('Plan\nGameplay target: `concept/combat.webp`')).toBe('concept/combat.webp');
    expect(approvedVisualTarget('Plan\n../concept/wrong.png')).toBeUndefined();
    expect(approvedVisualTarget('Plan\nconcept/../../wrong.png')).toBeUndefined();
    expect(approvedVisualTarget('Plan\nNo sample')).toBeUndefined();
  });

  it('labels each planning step in both UI languages', () => {
    expect(GAME_PLAN_STEPS.map(step => step['zh-CN'])).toEqual(['玩法', '画风', '引擎与技术', '计划', '制作']);
  });
});

// Findings of 2026-12-25 (planning review and the three Neon runs). Full starter list, as the daemon sends it.
describe('planning goes by the user\'s own words and what this computer can do', () => {
  const flat = ['side-2d', 'top-down-2d', 'isometric-2d', 'ui-2d', 'hd-2d'] as const;
  const deep = ['first-person-3d', 'third-person-3d', 'top-down-3d', 'isometric-3d', 'hd-2d'] as const;
  const shipped: GameEngineOption[] = [
    { engine: 'godot', name: 'Godot', available: false, missingTools: ['godot'], templates: [
      { id: 'godot4-2d', name: 'Godot 4 · 2D', perspectives: [...flat] }, { id: 'godot4-3d', name: 'Godot 4 · 3D', perspectives: [...deep] },
      { id: 'godot4-story', name: 'Godot 4 story kit · 2D', genres: ['visual-novel'], perspectives: ['ui-2d'] }] },
    { engine: 'phaser', name: 'Phaser', available: true, missingTools: [], templates: [{ id: 'phaser3-vite', name: 'Phaser 3 · 2D', perspectives: [...flat] }] },
    { engine: 'threejs', name: 'Three.js', available: true, missingTools: [], templates: [{ id: 'threejs-vite', name: 'Three.js · 3D', perspectives: [...deep] }] },
  ];
  const kart = 'A 3D kart racer: I drive a banana kart through a jungle, seen from behind';
  const plan = { ...planning, engineOptions: shipped };
  const onPhaser = { gamePlan: plan, engineProfile: phaser, templateId: 'phaser3-vite' };
  const planBlock = (input: Parameters<typeof composeOpenPixoGamePrompt>[0]) => blockOf(composeOpenPixoGamePrompt(input), GAME_PLAN_BLOCK_HEADING);
  const step = (input: Parameters<typeof composeOpenPixoGamePrompt>[0], from: string, to?: string) => {
    const block = planBlock(input);
    return block.slice(block.indexOf(from), to ? block.indexOf(to) : undefined);
  };
  const written = (input: Parameters<typeof composeOpenPixoGamePrompt>[0]) => step(input, '4. **Plan**');

  // The approve bar opens only for a complete plan in the latest reply; "OK, go ahead" closed it for good (G1).
  it('repeats the complete plan under any answer at step 4, because the button goes with it', () => {
    expect(written({ gamePlan: planning })).toMatch(/button is there only while your latest reply is the complete plan/);
    expect(written({ gamePlan: planning })).toMatch(/a question or a yes in chat.*in a line or two under the step label, then give the complete plan again, unchanged unless they asked for a change/);
    expect(written({ gamePlan: planning })).toMatch(/Before step 4, when the user only wants a question answered, answer it/);
    expect(renderGamePlanTurnNote('planning', 'en')).not.toMatch(/button/);
  });

  it('prints a view nobody chose as open, and settles it in step 1 (PR2)', () => {
    const open = composeOpenPixoGamePrompt({ ...onPhaser, gameSetup: { pitch: kart } });
    expect(blockOf(open, GAME_SETUP_BLOCK_HEADING)).toContain('- View: not decided. Settle it in step 1.');
    expect(step({ ...onPhaser, gameSetup: { pitch: kart } }, '1. **Gameplay**', '2. **Art**')).toMatch(/Settle the view too \(flat or 3D; .*\).*the user's own words .* win over the starter/);
    expect(blockOf(composeOpenPixoGamePrompt({ ...onPhaser, gameSetup: { pitch: kart, perspective: 'side-2d' } }), GAME_SETUP_BLOCK_HEADING)).not.toContain('not decided');
    expect(blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, gameSetup: { pitch: kart } }), GAME_SETUP_BLOCK_HEADING)).not.toContain('not decided');
  });

  it('offers the starter that fits when the confirmed view does not fit the current one (PR2)', () => {
    const engineStep = step({ ...onPhaser, gameSetup: { pitch: kart } }, '3. **Engine and tech**', '4. **Plan**');
    expect(engineStep).toMatch(/When .* does not fit the view confirmed in step 1 or what the user asked for, do not ask them to confirm it/);
    expect(engineStep).toContain('Three.js: `threejs-vite` (Three.js · 3D); ready on this machine.');
    expect(engineStep).toMatch(/Godot: `godot4-3d` \(Godot 4 · 3D\); not found on this machine/);
    expect(engineStep).not.toMatch(/phaser3-vite|godot4-2d|godot4-story/);
    expect(engineStep).toContain('"Engine: Three.js (`threejs-vite`)"');
    // The 2D and the 3D starter of one engine are different starters too.
    const godot: EngineProfile = { ...phaser, engine: 'godot', tools: [{ id: 'godot', resolved: true }] };
    expect(step({ gamePlan: plan, engineProfile: godot, templateId: 'godot4-2d' }, '3. **Engine and tech**', '4. **Plan**')).toContain('`godot4-3d`');
    // A view picked in the dialog, which chose the starter by it, leaves nothing to offer.
    expect(step({ ...onPhaser, gameSetup: { perspective: 'side-2d' } }, '3. **Engine and tech**', '4. **Plan**')).not.toMatch(/threejs-vite|godot4/);
  });

  it('lists the starters that run here when the engine of the project is missing', () => {
    const godot: EngineProfile = { ...phaser, engine: 'godot', tools: [{ id: 'godot', resolved: false }] };
    const engineStep = step({ gamePlan: plan, engineProfile: godot, templateId: 'godot4-2d', gameSetup: { perspective: 'side-2d' } }, '3. **Engine and tech**', '4. **Plan**');
    expect(engineStep).toMatch(/switch to an engine that runs here \(Phaser\)/);
    expect(engineStep).toContain('Phaser: `phaser3-vite` (Phaser 3 · 2D); ready on this machine.');
    expect(engineStep).toContain('"Engine: Phaser (`phaser3-vite`)"');
    // The user has answered that by approving the switch, so the build does not stop to ask it again.
    const build = (approvedPlan: string) => composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan }, engineProfile: godot, templateId: 'godot4-2d' });
    expect(build('Engine: Phaser (`phaser3-vite`)')).toContain('game scaffold --template <id>');
    expect(build('Engine: Phaser (`phaser3-vite`)')).not.toContain('Before writing code, scenes or assets that need a missing tool');
    expect(build('Engine: Godot')).toContain('Before writing code, scenes or assets that need a missing tool');
    // Both web engines install their packages the same way, so a PC without npm still needs to be told how.
    const withoutNpm = composeOpenPixoGamePrompt({
      ...onPhaser, engineProfile: { ...phaser, tools: [{ id: 'npm', resolved: true, standIn: 'pnpm' }] },
      gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan: 'Engine: Three.js (`threejs-vite`)' },
    });
    expect(withoutNpm).toContain('`npm` is not installed here and is not needed');
  });

  it('starts the build from the starter the approved plan names when the project holds another (PR2)', () => {
    const build = (approvedPlan: string, extra: object = {}) => planBlock({ ...onPhaser, gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan }, ...extra });
    const switched = build('A kart racer.\n\n**引擎：** Three.js（`threejs-vite`）\n\nStage 1: Drive');
    expect(switched).toContain('game scaffold --template <id> --json');
    expect(switched).toMatch(/This project was made with another starter than the approved plan names\. Before anything else/);
    expect(switched).toContain('Three.js: `threejs-vite` (Three.js · 3D); ready on this machine.');
    expect(switched).not.toMatch(/- Godot:|This project has no engine yet/);
    expect(build('Engine: Three.js\nStage 1: Drive')).toContain('`threejs-vite`');
    expect(build('A real 3D scene in Three.js.\nStage 1: Drive')).toContain('`threejs-vite`');
    const godot: EngineProfile = { ...phaser, engine: 'godot', tools: [{ id: 'godot', resolved: true }] };
    expect(build('Engine: Godot (`godot4-3d`)', { engineProfile: godot, templateId: 'godot4-2d' })).toMatch(/`godot4-3d`/);
    // Named as it is, already switched, or only mentioned beside the engine it has.
    for (const block of [
      build('Engine: Phaser\nNo Three.js needed.'), build('Phaser draws it, not Three.js.'), build('Stage 1: Drive'),
      build('Engine: Three.js (`threejs-vite`)', { engineProfile: { ...phaser, engine: 'threejs' }, templateId: 'threejs-vite' }),
      // An earlier turn made it a Three.js game by hand: nothing is left to swap.
      build('Engine: Three.js (`threejs-vite`)', { engineProfile: { ...phaser, engine: 'threejs' } }),
    ]) expect(block).not.toContain('game scaffold');
    // A refused swap has a way on, and a mention in passing is no order.
    expect(switched).toMatch(/delete nothing.*otherwise ask the user whether you may replace them yourself/);
    expect(switched).toMatch(/only mentions that engine and keeps the project's own, skip this/);
  });

  it.each([
    ['both starters named', 'Engine: from Phaser (`phaser3-vite`) to Three.js (`threejs-vite`)'],
    ['both starters named in Chinese', '引擎：从 Phaser（`phaser3-vite`）换成 Three.js（`threejs-vite`）'],
    ['only the old starter by its id', 'Engine: Three.js, replaces the `phaser3-vite` starter'],
    ['the engine on the next line', '**Engine:**\nThree.js (`threejs-vite`), replaces the Phaser starter'],
    ['a place in the game called an engine room', 'Engine room: the player fixes pumps.\n\nEngine: Three.js (`threejs-vite`)'],
  ])('reads the engine line of an approved plan with %s', (_name, line) => {
    const block = planBlock({ ...onPhaser, gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan: `A kart racer.\n\n${line}\n\nStage 1: Drive` } });
    expect(block).toMatch(/Starters:\n- Three\.js: `threejs-vite`/);
  });

  // Which of two engines a sentence asks for is for the agent to read: every rule for it here failed on some wording,
  // and then offered to bring the replaced starter back, or to replace the one the plan keeps.
  it.each([
    'Engine: from Phaser (`phaser3-vite`) to Three.js (`threejs-vite`)',
    'Engine: Phaser 3 (`phaser3-vite`), not Three.js (`threejs-vite`)',
    'Engine: Phaser 3 for now, we can move to Three.js later',
    'Engine: replace Phaser with Three.js',
    '引擎：Phaser 3，不换成 Three.js',
    '引擎：不用 Phaser，用 Three.js（`threejs-vite`）',
    '引擎：从 Phaser（`phaser3-vite`）切换到 Three.js（`threejs-vite`）',
  ])('leaves a line that names both engines to the agent: %s', line => {
    const approvedPlan = `A kart racer.\n\n${line}\n\nStage 1: Drive`;
    const block = planBlock({ ...onPhaser, gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan } });
    expect(block).toMatch(/This project is a Phaser game now \(starter `phaser3-vite`\), and the approved plan also names the starter below\. Read which one it asks for\. When it keeps the project's own, skip this\. When it asks for the other, swap it before anything else/);
    expect(block).toMatch(/delete nothing.*otherwise ask the user[^]*Starters:\n- Three\.js: `threejs-vite`/);
    expect(block).not.toContain('another starter than the approved plan names');
    // The starter was copied in for this plan, so nothing is left to read.
    const done = { templateId: 'threejs-vite', engineProfile: { ...phaser, engine: 'threejs' } as EngineProfile,
      gamePlan: { status: 'approved' as const, engineOptions: shipped, approvedPlan, settledEngine: planEngineLines(approvedPlan) } };
    expect(planBlock(done)).not.toContain('game scaffold');
    expect(gameIs3d(done)).toBe(true);
  });

  // The user can change the engine of the approved plan later, also in the chat that goes on with its first copy.
  it('offers the starter of an engine line that changed after the swap', () => {
    const plan = (line: string) => `A kart racer.\n\n${line}\n\nStage 1: Drive`;
    const first = plan('Engine: Three.js (`threejs-vite`)');
    const game = (approvedPlan: string, planNow?: string) => ({ templateId: 'threejs-vite', engineProfile: { ...phaser, engine: 'threejs' } as EngineProfile,
      gamePlan: { status: 'approved' as const, engineOptions: shipped, settledEngine: planEngineLines(first), approvedPlan, planNow } });
    const godot = plan('Engine: Godot (`godot4-2d`)');
    for (const changed of [game(godot), game(first, godot)]) {
      expect(planBlock(changed)).toMatch(/another starter than the approved plan names[^]*Starters:\n- Godot: `godot4-2d`/);
      expect(gameIs3d(changed)).toBe(false);
    }
    // Another change to the plan is no reason to ask again.
    expect(planBlock(game(`${first}\nStage 2: Race`))).not.toContain('game scaffold');
  });

  it('goes by the engine a line names first when it also mentions a third one', () => {
    const game = { ...onPhaser, gamePlan: { status: 'approved' as const, engineOptions: shipped,
      approvedPlan: 'A kart racer.\n\nEngine: Three.js (`threejs-vite`). Godot is not installed on this computer.\n\nStage 1: Drive' } };
    expect(planBlock(game)).toMatch(/Starters:\n- Three\.js: `threejs-vite`/);
    expect(gameIs3d(game)).toBe(true);
  });

  it.each(['4. **引擎：** Godot 4（`godot4-3d`）', '- **Game engine:** Godot 4 (`godot4-3d`)', '**游戏引擎**：Godot 4（`godot4-3d`）'])('finds the engine line %s', line => {
    const block = planBlock({ ...onPhaser, gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan: `A duel with phaser guns.\n\n${line}\n\nStage 1: Shoot` } });
    expect(block).toMatch(/another starter than the approved plan names[^]*Starters:\n- Godot: `godot4-3d`/);
  });

  it('offers a kit the engine line names by its id', () => {
    const kit = { id: 'threejs-survivors', name: 'Survivors kit', genres: ['roguelike' as const], perspectives: ['top-down-3d' as const] };
    const engineOptions = shipped.map(option => option.engine === 'threejs' ? { ...option, templates: [...option.templates, kit] } : option);
    const build = (approvedPlan: string) => planBlock({ ...onPhaser, gamePlan: { status: 'approved', engineOptions, approvedPlan } });
    expect(build('Engine: Three.js (`threejs-survivors`), replaces `phaser3-vite`')).toMatch(/Starters:\n- Three\.js: `threejs-survivors` [^`]*$/);
    expect(build('Engine: Three.js')).toMatch(/`threejs-vite`.*`threejs-survivors`/);
  });

  it('does not take a passing mention of another engine for the plan', () => {
    const block = planBlock({
      templateId: 'threejs-vite', engineProfile: { ...phaser, engine: 'threejs' },
      gamePlan: { status: 'approved', engineOptions: shipped, approvedPlan: 'A duel with phaser guns.\n\nStage 1: Shoot', settledEngine: '' },
    });
    expect(block).not.toContain('game scaffold');
    // A plan with this line is read there and nowhere else, so planning always asks for it.
    expect(planBlock({ gamePlan: planning }).split('4. **Plan**')[1]).toMatch(/the engine on a line of its own \("Engine: <name>" or "引擎：<名字>"\) that names no other engine/);
  });

  it('keeps the number or size the user gave as the finished game (N4)', () => {
    const gameplay = step({ gamePlan: planning }, '1. **Gameplay**', '2. **Art**');
    expect(gameplay).toMatch(/A number or size the user gave \(ten rooms, eight islanders\) is the finished game: plan for it, reach it through the stages, and never recommend less/);
    expect(gameplay).toMatch(/too much.*in one sentence and let them decide/);
  });

  it('mentions credits only when the pictures are paid with them, with and without the planning tool (N5)', () => {
    for (const planTool of [true, false]) {
      const own = composeOpenPixoGamePrompt({ gamePlan: planning, planTool, planArt: { credits: false, picturePerDirection: true },
        mediaContractBlock: renderGameMediaGenerationContract({ planning: true, modelCatalog: { ...catalogue, image: ['codex-image'], defaultImageModel: 'codex-image' } }) });
      const block = blockOf(own, GAME_PLAN_BLOCK_HEADING);
      expect(block).toContain('say nothing about credits or an art budget');
      expect(block).not.toMatch(/more credits|credits a new image|art budget line/);
      const paid = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning, planTool, planArt: { credits: true, picturePerDirection: false } }), GAME_PLAN_BLOCK_HEADING);
      expect(paid).toContain(`about ${ART_BUDGET_ESTIMATE_CREDITS.image} credits a new image`);
      expect(paid).toMatch(/more stages, more time and more credits/);
    }
  });

  it('knows a 3D game by its view, then its starter, then its engine, and asks for no pose pictures there (PR4)', () => {
    const godot: EngineProfile = { ...phaser, engine: 'godot', tools: [{ id: 'godot', resolved: true }] };
    const three: EngineProfile = { ...phaser, engine: 'threejs' };
    for (const input of [{ engineProfile: godot, templateId: 'godot4-3d' }, { engineProfile: three }]) {
      expect(gameIs3d(input)).toBe(true);
      expect(written({ gamePlan: planning, ...input })).toMatch(/how its characters and props are made/);
      expect(written({ gamePlan: planning, ...input })).not.toMatch(/one image each/);
    }
    for (const input of [{ engineProfile: godot, templateId: 'godot4-2d' }, { engineProfile: three, gameSetup: { perspective: 'hd-2d' as const } }, { engineProfile: godot, templateId: 'godot4-3d', gameSetup: { perspective: 'side-2d' as const } }]) {
      expect(gameIs3d(input)).toBe(false);
      expect(written({ gamePlan: planning, ...input })).toMatch(/one image each/);
    }
  });

  // The kart racer was planned and started on the 2D starter: its first build must not draw poses either.
  it('goes by the starter the approved plan names, and says so while the view is open', () => {
    const approved = (approvedPlan: string) => ({ ...onPhaser, gamePlan: { status: 'approved' as const, engineOptions: shipped, approvedPlan } });
    expect(gameIs3d(approved('Engine: Three.js (`threejs-vite`)'))).toBe(true);
    expect(composeOpenPixoGamePrompt(approved('Engine: Three.js (`threejs-vite`)'))).toContain('This game is 3D. Its characters are models');
    expect(gameIs3d(approved('Engine: Phaser'))).toBe(false);
    expect(written(onPhaser)).toContain('In 3D they are models or shapes moved in code and need none of these pictures.');
    expect(written({ ...onPhaser, gameSetup: { perspective: 'side-2d' } })).not.toContain('In 3D they are models');
  });

  // 堕天, 2026-12-29: a picture for every direction came to 2,415 for the game. Four directions drawn on one sheet matched.
  it('counts the sheets that hold the directions where no clip can be made (PR3)', () => {
    const count = (picturePerDirection: boolean) => written({ gamePlan: planning, planArt: { credits: false, picturePerDirection } });
    expect(count(true)).toMatch(/for each state the sheets that hold the directions it faces/);
    expect(count(true)).toMatch(/four directions of four frames are one image/);
    expect(count(false)).toMatch(/its states, one image each, plus its design/);
  });

  it('asks the plan what each screen shows, and leaves sizes and files to the build (PR6)', () => {
    const plan = written({ gamePlan: planning });
    expect(plan).toMatch(/For each screen say what it shows and what the player can do there/);
    // "Other": the plan still names the chosen picture by its path.
    expect(plan).toMatch(/Leave pixel sizes, other file and folder names and version numbers to the build/);
    expect(plan).not.toMatch(/dimensions|asset files|scaling rules/);
    expect(plan).toContain('Never invent a path');
    expect(plan).toMatch(/frames, controls, bars and the main subject in the art/);
    expect(written({ gamePlan: planning, gameExperience: 'experienced' })).not.toMatch(/Leave pixel sizes/);
  });

  // Plan mode chosen for a chat of a game that is being built; "New game plan" is not in that prompt.
  it('does not reopen the setup answers in a review of a game with an approved plan', () => {
    const setup = blockOf(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: Drive' }, sessionMode: 'plan', gameSetup: { genre: 'racing', pitch: kart } }), GAME_SETUP_BLOCK_HEADING);
    expect(setup).toMatch(/Treat them as requirements/);
    expect(setup).not.toMatch(/starting points|New game plan|not decided|configure it before building/);
  });
});

describe('how style samples are paid comes from the models this run really has (PR5)', () => {
  const media = (modelCatalog: Partial<GameMediaModelCatalog>) => renderGameMediaGenerationContract({ planning: true, modelCatalog: { ...catalogue, ...modelCatalog } });

  it('offers an art card only to a user who can still set a budget', () => {
    const unset = media({ artBudgetUnset: true });
    expect(unset).toContain('<art-request credits="');
    expect(unset).toContain(`about ${ART_BUDGET_ESTIMATE_CREDITS.image} credits`);
    // The user may have picked five looks to compare, and a quick game gets two.
    expect(unset).toMatch(/an art card whose credits cover every sample you offer, for example for three:/);
    expect(unset).toMatch(/set the budget for planning images in one click/);
    expect(unset).toMatch(/In ask mode, build art still needs a new card/);
    // Signed out, or a budget of 0: nobody could press its button.
    const none = media({});
    expect(none).not.toMatch(/<art-request|art budget/);
    expect(none).toMatch(/describe .* styles in words, using concrete differences in rendering, lighting and composition/i);
    expect(none).toMatch(/connecting Codex or an image API key in Settings/);
  });

  it('says what a sample costs, or that it costs no credits', () => {
    const own = media({ image: ['codex-image'], defaultImageModel: 'codex-image' });
    expect(own).toMatch(/no OpenPixo credits.*provider may charge/);
    expect(own).not.toMatch(/<art-request|art budget|credits a sample/);
    const paid = media({ image: ['openpixo-image'], budgetImageModels: ['openpixo-image'], defaultImageModel: 'openpixo-image' });
    expect(paid).toContain(`about ${ART_BUDGET_ESTIMATE_CREDITS.image} credits a sample`);
    expect(paid).toMatch(/Say what a round costs in a line before you make it/);
    expect(paid).not.toContain('<art-request');
  });

  it('knows what the plan\'s art list needs from the same models', () => {
    const facts = (modelCatalog: Partial<GameMediaModelCatalog>, extra: object = {}) => gamePlanArtFacts({ modelCatalog: { ...catalogue, ...modelCatalog }, ...extra });
    const paid = { budgetImageModels: ['openpixo-image'] };
    expect(facts({ image: ['codex-image'], defaultImageModel: 'codex-image' })).toEqual({ credits: false, picturePerDirection: true });
    expect(facts({ image: ['codex-image', 'openpixo-image'], ...paid, defaultImageModel: 'codex-image', loopVideo: true })).toEqual({ credits: false, picturePerDirection: false });
    expect(facts({ image: ['codex-image', 'openpixo-image'], ...paid, defaultImageModel: 'openpixo-image' })?.credits).toBe(true);
    // The budget they would set pays for the hosted clip as well, so no picture for each direction.
    expect(facts({ artBudgetUnset: true })).toEqual({ credits: true, picturePerDirection: false });
    expect(facts({ image: ['codex-image'], defaultImageModel: 'codex-image', artBudgetUnset: true })).toEqual({ credits: false, picturePerDirection: true });
    expect(facts({})?.credits).toBe(false);
    expect(facts({ artBudgetUnset: true }, { mediaExecution: { mode: 'disabled' } })?.credits).toBe(false);
    expect(gamePlanArtFacts({})).toBeUndefined();
  });

  it('points at the media section from the art step, with no rule of its own about payment', () => {
    const art = blockOf(composeOpenPixoGamePrompt({ gamePlan: planning }), GAME_PLAN_BLOCK_HEADING);
    expect(art).toMatch(/The media section says which image models can make them, how they are paid and what to do when there is none/);
    expect(art).not.toContain('<art-request');
  });
});
