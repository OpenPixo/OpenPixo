import { describe, expect, it } from 'vitest';
import type { EngineProfile } from '../src/api/game-project.js';
import { gamePlanDocument } from '../src/api/game-plan-file.js';
import { renderPriorRunContextWarning, withoutPriorRunContextWarning } from '../src/prompts/context-warning.js';
import { LEAN_WHOLE_GAME_GOAL } from '../src/prompts/lean-game.js';
import { renderGameMediaGenerationContract } from '../src/prompts/media-contract.js';
import { composeOpenPixoGamePrompt, renderGameRecipesBlock, type GameProjectPromptInput } from '../src/prompts/openpixo-game.js';
import { renderProjectSkillIndex } from '../src/prompts/skill-index.js';

const PHASER: EngineProfile = {
  detectorVersion: 1, engine: 'phaser', engineVersion: '3.90.0', confidence: 'certain', evidence: ['package.json'], languages: ['TypeScript'],
  assetRoots: ['public/assets'], importMetadata: 'none', commands: { build: { argv: ['npm', 'run', 'build'], cwd: '.', timeoutMs: 1 } },
  tools: [{ id: 'npm', resolved: true, source: 'path' }], detectedAt: 0,
};
const compose = (input: GameProjectPromptInput) => {
  const planning = input.gamePlan?.status === 'planning';
  return composeOpenPixoGamePrompt({ baseDir: 'C:/game', engineProfile: PHASER, templateId: 'phaser3-vite', ...input,
    mediaContractBlock: renderGameMediaGenerationContract({ engineProfile: PHASER, planning, ...(input.lean ? { lean: true } : {}) }) });
};
const building: GameProjectPromptInput = { gamePlan: { status: 'approved', approvedPlan: 'Stage 1: The gate', planFile: true } };
const planning: GameProjectPromptInput = { gamePlan: { status: 'planning', engineOptions: [], artStyles: [] } };

/** What held the work back, by the words the normal rules use for it. */
const LIMITS = {
  building: ['smallest complete change', 'do not add features, effects', 'Keep visual evaluation within 60 to 90 seconds', 'Do not hunt for more to polish',
    'Start with one playable screen even if', 'Make other art only for what no picture shows', 'A piece that is plainer than in the picture is not done', 'and all required comparisons'],
  planning: ['the core loop on one screen; rewards, a map and other systems come later'],
};

describe('the lean rules', () => {
  it('leave the detailed ones as they are for every other agent', () => {
    for (const [input, limits] of [[building, LIMITS.building], [planning, LIMITS.planning]] as const) {
      const normal = compose(input);
      expect(compose({ ...input, lean: false })).toBe(normal);
      for (const limit of limits) expect(normal).toContain(limit);
      expect(normal).not.toContain(LEAN_WHOLE_GAME_GOAL);
    }
  });

  it('drops what held the work back and gives the whole game as the goal', () => {
    for (const [input, limits] of [[building, LIMITS.building], [planning, LIMITS.planning]] as const) {
      const lean = compose({ ...input, lean: true });
      for (const limit of limits) expect(lean).not.toContain(limit);
      expect(lean).toContain(LEAN_WHOLE_GAME_GOAL);
    }
    const lean = compose({ ...building, lean: true });
    expect(lean).toContain('make it as good as you can within the plan');
    expect(lean).toMatch(/hold it against the plan, item by item[^\n]+smaller than promised/u);
    // The starter ships the old limits in the game's own folder.
    expect(lean).toMatch(/`VISUALS\.md`\) may limit how long you look[^\n]+these instructions win/u);
    expect(lean.length).toBeLessThan(compose(building).length * 0.6);
  });

  it('keeps every approval, the stop after a stage and the proof that it plays', () => {
    const lean = compose({ ...building, lean: true });
    for (const kept of [
      'Before generating any art, list what you will make', 'wait for the user\'s OK', 'Never start the next stage until the user says so',
      'waits for the user\'s yes in the app', 'Only after a passing input replay in this turn', 'write the exact line "Stage complete." or "阶段完成。"',
      'Never say the game builds, runs, or is verified unless', 'only when a playtest in this run drove its core loop with real input', 'Never supply canned results',
      '<question-form id="game-question"', 'a line starting `Built:`', 'Start every build reply with the stage label',
      'Chinese, Japanese and Korean text 18 px or more', 'one full-viewport canvas', 'sound search', 'Use real sounds before beeps',
      'Measure how long it lasts', 'One image flipped, slid or bobbed in code is not an animation', 'names of models and providers out of your reply',
      'Decide by `error.nextStep` only', 'game picture <screen>', 'autoReference: true',
    ]) expect(lean, kept).toContain(kept);
    const plan = compose({ ...planning, lean: true });
    for (const kept of ['Only the user\'s approval ends planning', 'you cannot approve for them', 'Ready for approval.', 'never invent a path for samples nobody made']) expect(plan, kept).toContain(kept);
  });

  it('asks the plan for every place and story moment, in a list that is not read as stages', () => {
    const plan = compose({ ...planning, lean: true });
    expect(plan).toMatch(/"### The whole game" or "### 整个游戏"[^\n]+how big it is in screens[^\n]+One line for each story moment/u);
    const document = gamePlanDocument(`Step 4 of 5: Plan
A courier walks home through three valleys.

## The whole game
- Gate valley: 4 screens wide, 1 high, leads to the mill. The first jumps. Picture: concept/gate.png. Stage 1
- Mill: 2 screens wide, back to the valley. A wheel to stop. Needs a picture. Stage 2
- The letter: an old woman at the gate asks for help, in a talk. Stage 1

Stage 1: The gate
Walk the valley.
Screen target: Gate = concept/gate.png
Pictures: 4

Stage 2: The mill
Stop the wheel.
Pictures: 3

## Art
Everything above.
Ready for approval.`);
    expect(document?.stages.map(stage => stage.title)).toEqual(['The gate', 'The mill']);
    expect(document?.about).toContain('Mill: 2 screens wide');
  });

  // last-light, 2026-12-31: "no empty sky at the end" became the same dragons spread over a longer time. The agent had played both versions
  // and compared who won and how long it took. A line drawn past the gate of a runway did nothing, and nothing said so.
  it('looks behind a wish for what the person wants to do, and plays the whole part before and now', () => {
    const lean = compose({ ...building, lean: true });
    expect(lean).toMatch(/A wish about how the game plays[^\n]+names what somebody noticed[^\n]+what they want to do or feel there[^\n]+the same player plays both versions[^\n]+not only the moment they named[^\n]+game freeze --before-turn/u);
    expect(lean).toMatch(/what there is to do, decide and wait for/u);
    expect(lean).toMatch(/what a person obviously means happens[^\n]+or the game shows what was wrong/u);
  });

  // The tower path game, 2026-12-31: from its fifth wave on one only watched, though new things came until the end. New is not harder.
  it('asks in the finished game what a late minute wants of the player', () => {
    for (const lean of [true, false]) expect(compose({ ...building, lean }), String(lean)).toContain('what a late minute or level asks that the first did not');
  });

  // Bench, 2026-12-30: twice a red cape came from a shader, which turned the sword and the candle wax red as well.
  it('names the command for another colour of one part before a shader is written, in both versions', () => {
    for (const lean of [true, false]) expect(compose({ ...building, lean }).replaceAll('\n', ' '), String(lean)).toMatch(/one part of a figure, such as its coat[^|]{0,60}asset repaint` on all its pictures[^|]{0,20}shader/u);
  });

  // 长夜, 2026-12-28: the hunters shrank by a fifth when they walked, and the shop was yellow boxes and system text.
  it('keeps a character one size in every state and builds interface from its picture', () => {
    const lean = compose({ ...building, lean: true });
    // The rule names the goal, the tool and the skill. The commands are in the skill.
    expect(lean).toMatch(/A character keeps its size, its footing and as much of its body in every state[^\n]+`--match`[^\n]+asset frames[^\n]+`sprite-animation-pipeline` skill before the first sheet/u);
    for (const said of ['is built from the pieces in its picture', 'cut them out before you write the scene',
      'Ship a font like the picture\'s']) expect(lean, said).toContain(said);
    expect(compose({ ...planning, lean: true })).toContain('Screens made of interface that have a picture are always built that way');
  });

  // 龙骨城, 2026-12-28: nothing said that menus move. camp-day, 2026-12-30: a Godot game painted its plates anew from a line of style, with
  // corners the picture never had. An engine without the command still makes its pieces as art.
  it('cuts the interface of a 2D Godot game from its picture too, and asks for menus that feel alive', () => {
    const made = (engine: string, templateId?: string) => composeOpenPixoGamePrompt({ ...building, lean: true, baseDir: 'C:/game', ...(templateId ? { templateId } : {}), gameSetup: { perspective: 'side-2d' },
      engineProfile: { ...PHASER, engine: engine as typeof PHASER.engine, engineVersion: '4.7.1' } });
    const godot = made('godot', 'godot4-2d'), unity = made('unity');
    expect(godot).toContain('2D Phaser or Godot game cut them out');
    expect(godot).not.toContain('Make them as art from that picture');
    expect(unity).toContain('Make them as art from that picture, several in one sheet');
    expect(unity).not.toContain('cut them out');
    for (const lean of [godot, compose({ ...building, lean: true })]) {
      expect(lean).toMatch(/Menus are part of the play and should feel alive[^\n]+How is yours to design/u);
      // A font needs no yes any more (D16): the shared rule names the command.
      expect(lean).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" font add <style>');
      expect(lean).not.toContain('carry on and ask at the end');
    }
  });

  // 堕天, 2026-12-29: "read one when you are unsure" left every fight skill unopened, the pictures were stills, and
  // "some obstacles can be walked through" stood only in a file of the game.
  it('has a fight read about before it is written, watched in motion, and its known faults told to the user', () => {
    const lean = compose({ ...building, lean: true });
    expect(lean).toMatch(/read its SKILL\.md, also where you feel sure/u);
    expect(lean).toMatch(/A blow lands where it is drawn[^\n]+Before you write a fight, read the `enemy-ai-state-machines` and `game-feel-juice` skills/u);
    expect(lean).toMatch(/watch it move[^\n]+`game-feel-review` skill says how to watch[^\n]+when the user says it doesn't feel right/u);
    expect(lean).toContain('{"burst":"swing","seconds":1.2}');
    expect(lean).toContain("`burst: 'crowd'`");
    expect(lean).toMatch(/The reply that ends a stage is for someone who wants to play[^\n]+everything you know is still missing[^\n]+also what the plan never mentioned/u);
    // The skills are files a text-only or read-only turn cannot open.
    expect(compose({ ...planning, lean: true })).not.toContain('game-feel-review');
  });

  // 堕天 again: its list said "houses and gate" and "item values", so the art helper made up a chapel and the item box lost two lines.
  it('has a picture written down by what stands in it and what its panels say', () => {
    const lean = compose({ ...building, lean: true });
    expect(lean).toMatch(/name each thing from the picture before you order art, since whatever an order leaves open gets invented/u);
    // Its second stage ordered 94 pictures and laid out 20 rooms while its two layout pictures were still being painted.
    expect(lean).toMatch(/Before you lay out a screen or place that has no picture yet, or order its art, make its layout image[^\n]+and take both from it/u);
    expect(lean).toMatch(/piece by piece and line by line[^\n]+no frame is pulled out of its shape/u);
    expect(lean).toContain('`PaintedFrame.around`, `plate`');
    // Its town stayed made up after a repair: the approved pictures were used up, and nobody asked for more.
    expect(lean).toMatch(/`Still missing: World map = [^`]+`[^\n]+Make what is missing before the completion line\. Ask first for all the art that takes, with the number of pictures, also when the project notes call the art finished/u);
    // Its first lines listed the game's additions and work of later stages, in the order of the plan.
    expect(lean).toMatch(/the biggest gap first: `Still missing:[^\n]+would miss or find plainer, not what you added or a later stage brings/u);
    const withoutFile = compose({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: The gate' }, lean: true });
    expect(withoutFile).not.toContain('Still missing:');
    expect(withoutFile).toContain('If it takes art nobody has approved, ask for that art before you call the stage complete.');
  });

  it('leaves cutting to flat games and never points a 3D game at pose sheets', () => {
    const threeD = composeOpenPixoGamePrompt({ ...building, lean: true, gameSetup: { perspective: 'third-person-3d' }, engineProfile: PHASER,
      mediaContractBlock: renderGameMediaGenerationContract({ lean: true, threeDimensional: true }) });
    expect(threeD).not.toContain('game picture <screen>');
    expect(threeD).toContain('Draw no pose or walk sheets');
    expect(threeD).toContain('Make them as art from that picture, several in one sheet');
  });

  it('keeps the full rules for a text-only provider, which cannot look anything up', () => {
    const input: GameProjectPromptInput = { ...building, streamFormat: 'plain' };
    expect(compose({ ...input, lean: true })).toBe(compose(input));
  });

  it('gives no walk recipe where nothing can loop a clip', () => {
    const catalog = { image: ['codex-image'], video: [], audioMusic: [], audioSpeech: [], audioSfx: [] };
    expect(renderGameMediaGenerationContract({ lean: true, modelCatalog: { ...catalog, loopVideo: false } })).toContain('Nothing connected here can loop a video clip');
    expect(renderGameMediaGenerationContract({ lean: true, modelCatalog: { ...catalog, loopVideo: true } })).toContain('sprite-walk-8dir --source-run');
  });

  it('names each skill in a line, without its triggers', () => {
    const skills = [{ id: 'game-feel-juice', name: 'Game feel', description: 'Make hits land in Godot 4.3 and Phaser. Use when polishing.', triggers: ['打击感'], skillPath: '.pixo-skills\\juice\\SKILL.md' },
      { id: 'long', name: 'Long', description: `${'word '.repeat(60)}end`, triggers: [], skillPath: 'b/SKILL.md' }];
    const [first, second] = renderProjectSkillIndex(skills, { lean: true }).split('\n').slice(-2);
    expect(first).toBe('- game-feel-juice: Make hits land in Godot 4.3 and Phaser. `.pixo-skills/juice/SKILL.md`');
    expect(second).toMatch(/word… `b\/SKILL\.md`$/u);
    expect(second!.length).toBeLessThan(210);
  });

  it('lists only the recipes that passed a check and says there are more', () => {
    const recipes = [{ id: 'openpixo/ok', title: 'Fine', surface: 'image', verified: true }, { id: 'openpixo/new', title: 'New', surface: 'image', verified: false }];
    const lean = renderGameRecipesBlock(recipes, undefined, true);
    expect(lean).toContain('openpixo/ok');
    expect(lean).not.toContain('openpixo/new');
    expect(lean).toContain('+1 more');
  });
});

describe('the note that asks a turn to stay compact', () => {
  const warning = renderPriorRunContextWarning(['a previous run reported 924126 input tokens']);
  it('goes from the start of the transcript and leaves the rest as it was', () => {
    expect(warning).toContain('Keep this turn compact');
    expect(withoutPriorRunContextWarning(`${warning}\n\n## user\nBuild stage 1`)).toBe('## user\nBuild stage 1');
  });
  it('is left alone when it is not the app\'s own opening note', () => {
    for (const text of ['', '## user\nBuild it', `## user\n${warning}\n\nWhat is this?`, '## context warning\nMine\n\nrest', warning]) expect(withoutPriorRunContextWarning(text)).toBe(text);
  });
});
