import { PRODUCT_CLI_NAME } from '../src/product.js';
import { renderProjectSkillIndex } from '../src/prompts/skill-index.js';
import { describe, expect, it } from 'vitest';
import type { EngineProfile } from '../src/api/game-project.js';
import { projectHasUserArtDirection, type ProjectArtStylePromptInput } from '../src/api/styles.js';
import { GAME_ART_DECISION_HEADING, renderArtBudgetTurnNote, renderGameMediaGenerationContract } from '../src/prompts/media-contract.js';
import { IMAGE_OUTPUT_MAX_EDGE } from '../src/api/media.js';
import {
  composeOpenPixoGamePrompt,
  composeOpenPixoStandingRules,
  OPENPIXO_STANDING_RULES_MAX_BYTES,
  renderGameVerificationBlock,
  GAME_ART_STYLE_BLOCK_HEADING,
  GAME_ENGINE_BLOCK_HEADING,
  GAME_MEDIA_CONTRACT_HEADING,
  GAME_RECIPES_BLOCK_HEADING,
  GAME_VERIFICATION_BLOCK_HEADING,
  renderGameRecipesBlock,
  renderGameArtStyleBlock,
  renderGameSetupBlock,
} from '../src/prompts/openpixo-game.js';

it('carries explicit helpers into planning and resolves their dependencies only for web builds', () => {
  const setup = { modules: ['crafting' as const] };
  const web = renderGameSetupBlock(setup, true, false, 'phaser');
  expect(web).toContain('Requested gameplay helpers: crafting');
  expect(web).toContain('inventory, crafting');
  expect(web).toContain('verify the materials consumed');
  for (const block of [
    renderGameSetupBlock(setup, false, false, 'phaser'),
    renderGameSetupBlock(setup, true, true, 'phaser'),
    renderGameSetupBlock(setup, true, false, 'godot'),
  ]) {
    expect(block).toContain('Requested gameplay helpers: crafting');
    expect(block).not.toMatch(/src\/openpixo-view|--starter-inputs/);
  }
});

it('offers the matching default Phaser replay for an action kit and its optional run loop', () => {
  const setup = { genre: 'action RPG' };
  expect(renderGameSetupBlock(setup, true, false, 'phaser')).toContain('--starter-inputs action-rpg');
  expect(renderGameSetupBlock({ ...setup, modules: ['runs'] }, true, false, 'phaser')).toContain('--starter-inputs roguelike');
  expect(renderGameSetupBlock({ genre: 'roguelike' }, true, false, 'phaser')).toContain('--starter-inputs roguelike');
  expect(renderGameSetupBlock({ ...setup, architecture: { combat: 'none' } }, true, false, 'phaser')).not.toContain('--starter-inputs');
  expect(renderGameSetupBlock(setup, true, false, 'threejs')).not.toContain('--starter-inputs');
  expect(renderGameSetupBlock(setup, true, false, 'godot')).not.toContain('--starter-inputs');
  expect(renderGameSetupBlock(setup, true, true, 'phaser')).not.toContain('--starter-inputs');
});

const PHASER_PROFILE: EngineProfile = {
  detectorVersion: 1,
  engine: 'phaser',
  engineVersion: '3.80.1',
  confidence: 'certain',
  evidence: ['package.json'],
  languages: ['TypeScript'],
  assetRoots: ['public/assets', 'src/assets'],
  importMetadata: 'none',
  commands: {
    build: { argv: ['npm', 'run', 'build'], cwd: '.', timeoutMs: 120_000 },
    run: { argv: ['npm', 'run', 'dev'], cwd: '.', timeoutMs: 60_000 },
  },
  tools: [{ id: 'npm', resolved: true, source: 'path' }],
  detectedAt: 0,
};

const PIXEL_STYLE: ProjectArtStylePromptInput = {
  id: '16-bit-pixel',
  title: '16-bit pixel',
  prompt: 'Crisp pixel clusters with a limited palette.',
  negativePrompt: 'Blur, gradients, antialiasing.',
  palette: ['#243047', '#F8D080'],
  constraints: {
    pixelSize: 32,
    outline: 'One-pixel dark outline',
    background: 'transparent',
    recommendedResolution: '1024x1024',
  },
};

describe('OpenPixo imported game project prompt', () => {
  it('presents a matching starter only as an optional, read-only reference for an approved build', () => {
    const recipes = [{ id: 'openpixo/starter-survivors', title: 'Horde survival', surface: 'code', category: 'starter', verified: false }];
    const prompt = composeOpenPixoGamePrompt({ recipes, gamePlan: { status: 'approved' } });
    expect(prompt).toContain('recipe show openpixo/starter-survivors --json');
    expect(prompt).toContain('read-only reference');
    expect(prompt).toContain('approved plan');
    expect(prompt).toContain('Never run a starter');
    expect(prompt).not.toContain('recipe run openpixo/starter-survivors');
    expect(renderGameRecipesBlock(recipes)).toContain('unverified');
    expect(composeOpenPixoGamePrompt({ recipes, gamePlan: { status: 'planning' } })).not.toContain('openpixo/starter-survivors');
    expect(composeOpenPixoGamePrompt({ recipes, streamFormat: 'plain' })).not.toContain('openpixo/starter-survivors');
  });

  it('omits the art style block when the project has no style', () => {
    const prompt = composeOpenPixoGamePrompt({});
    expect(prompt).not.toContain(GAME_ART_STYLE_BLOCK_HEADING);
    expect(composeOpenPixoGamePrompt({ artStyle: null })).toBe(prompt);
    expect(renderGameArtStyleBlock(undefined)).toBe('');
    expect(renderGameArtStyleBlock(null)).toBe('');
  });

  it('keeps the project style facts before media instructions and supplies the style flag', () => {
    const prompt = composeOpenPixoGamePrompt({ engineProfile: PHASER_PROFILE, artStyle: PIXEL_STYLE });
    for (const text of [
      '16-bit pixel (16-bit-pixel)',
      PIXEL_STYLE.prompt,
      PIXEL_STYLE.negativePrompt,
      '#243047, #F8D080',
      'Pixel size: 32',
      'Outline: One-pixel dark outline',
      'Default background: transparent',
      'Recommended resolution: 1024x1024',
      'This style is a starting point the user picked in setup: make one style sample with it and the others in different looks',
      'their direction and the chosen reference decide the look, not this style',
      'code-only recipes ignore them',
      'the host adds this style to every image request and image recipe run on its own; do not pass `--style`',
    ]) expect(prompt).toContain(text);
    expect(prompt).not.toContain('Keep newly generated assets consistent');
    const order = [GAME_ENGINE_BLOCK_HEADING, GAME_ART_STYLE_BLOCK_HEADING, GAME_MEDIA_CONTRACT_HEADING]
      .map((heading) => prompt.indexOf(heading));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('makes the style advisory once the user has set the look', () => {
    const prompt = composeOpenPixoGamePrompt({ engineProfile: PHASER_PROFILE, artStyle: { ...PIXEL_STYLE, advisory: true } });
    const block = prompt.slice(prompt.indexOf(GAME_ART_STYLE_BLOCK_HEADING), prompt.indexOf('\n## ', prompt.indexOf(GAME_ART_STYLE_BLOCK_HEADING) + 1));
    expect(block).toContain('Starting style: 16-bit pixel (16-bit-pixel)');
    expect(block).toContain('win over it wherever they differ');
    expect(block).toContain(`Style notes, to use only where they fit the user's direction: ${PIXEL_STYLE.prompt}`);
    expect(block).toContain('The host no longer adds this style to image requests');
    expect(block).not.toContain('and pass the style reference image');
    expect(block).toContain('pass `--style 16-bit-pixel` only when the user asks');
    // Its rules are not stated as rules any more.
    expect(block).not.toContain('Positive style:');
    expect(block).not.toContain('Outline: One-pixel dark outline');
    expect(block).not.toContain('Recommended resolution');
    expect(block).not.toContain('starting point the user picked in setup');
  });

  it('counts a picked reference, written direction or reference images as the user setting the look', () => {
    expect(projectHasUserArtDirection(undefined)).toBe(false);
    expect(projectHasUserArtDirection({ artStyleId: 'painted-fantasy' })).toBe(false);
    expect(projectHasUserArtDirection({ gameSetup: { art: { styleId: 'painted-fantasy', palette: ['#112233'] } } })).toBe(false);
    expect(projectHasUserArtDirection({ styleReference: 'concept/style-2.png' })).toBe(true);
    expect(projectHasUserArtDirection({ gameSetup: { art: { direction: 'bold black contours, flat vivid colours' } } })).toBe(true);
    expect(projectHasUserArtDirection({ gameSetup: { art: { direction: '   ' } } })).toBe(false);
    expect(projectHasUserArtDirection({ gameSetup: { art: { references: ['refs/a.png'] } } })).toBe(true);
  });

  it('gives a text-only provider style facts without image tool instructions', () => {
    const prompt = composeOpenPixoGamePrompt({ streamFormat: 'plain', artStyle: PIXEL_STYLE });
    expect(prompt).toContain(GAME_ART_STYLE_BLOCK_HEADING);
    expect(prompt).toContain(PIXEL_STYLE.prompt);
    expect(prompt).toContain(PIXEL_STYLE.negativePrompt);
    expect(prompt).toContain('#243047, #F8D080');
    expect(prompt).toContain('no filesystem or tool execution');
    expect(prompt).not.toContain(`${PRODUCT_CLI_NAME} media generate --style`);
    expect(prompt).not.toContain('pass the same style to image recipe runs');
    expect(prompt).not.toContain(GAME_MEDIA_CONTRACT_HEADING);
  });

  it('works in an existing project without a plan conversation', () => {
    const prompt = composeOpenPixoGamePrompt({
       baseDir: 'C:\\Games\\My Game' ,
      locale: 'zh-CN',
      skillName: 'Asset batch', skillBody: 'Read SKILL.md first.',
      pluginBlock: 'Enabled project MCP: game-tools',
      activeStageBlocks: ['Current stage: validate assets'],
      planToolNote: 'Use update_plan.',
      userInstructions: 'Prefer the existing engine.',
      projectInstructions: 'Run the headless game checks.',
    });
    expect(prompt).toContain('# OpenPixo game development workbench');
    expect(prompt).toContain(JSON.stringify('C:\\Games\\My Game'));
    expect(prompt).toContain('write everything the user reads in the user\'s language');
    expect(prompt).toContain('zh-CN');
    for (const text of ['Read SKILL.md first.', 'game-tools', 'validate assets', 'Use update_plan.', 'Prefer the existing engine.', 'Run the headless game checks.']) {
      expect(prompt).toContain(text);
    }
    expect(prompt).not.toContain('Quick brief — 30 seconds');
    expect(prompt).not.toContain('screen-file-first rule');
    expect(prompt).toContain('<question-form>');
    expect(prompt).toContain('approval');
  });

  it('keeps planning and text-only provider limitations explicit', () => {
    const prompt = composeOpenPixoGamePrompt({ baseDir: '/games/test', sessionMode: 'plan', streamFormat: 'plain' });
    expect(prompt).toContain('wait for the user to request execution');
    expect(prompt).toContain('no filesystem or tool execution');
  });

  it('points every tool run at the project notes and writes them only at the end of a turn that can edit', () => {
    const build = composeOpenPixoGamePrompt({ baseDir: '/g' });
    expect(build).toContain('Project notes: `AGENTS.md`');
    expect(build).toContain('as the last step of the turn, never in the middle');
    // Notes that prescribed a full menu playtest and saved evidence made every later turn repeat it (2026-11-16).
    expect(build).toContain('not a checklist every later turn must run, a record of this turn\'s evidence or screenshots, or a history of changes');
    // Scope: a menu redo added petals, glows and a hotkey nobody asked for.
    expect(build).toContain('do not add features, effects, shortcuts, screens or text nobody asked for');
    const plan = composeOpenPixoGamePrompt({ baseDir: '/g', sessionMode: 'plan' });
    expect(plan).toContain('Project notes: `AGENTS.md`');
    expect(plan).not.toContain('update the notes');
    expect(plan).not.toMatch(/PIXO_BIN|media generate|--prompt-file|Wire it in/);
    const review = composeOpenPixoGamePrompt({
      baseDir: '/g', sessionMode: 'plan',
      gamePlan: { status: 'approved', approvedPlan: 'Build the orchard puzzle' },
    });
    expect(review).toContain('Build the orchard puzzle');
    expect(review).not.toMatch(/PIXO_BIN|media generate|--prompt-file|Wire it in/);
    expect(composeOpenPixoGamePrompt({ baseDir: '/g', streamFormat: 'plain' })).not.toContain('Project notes');
  });

  it('keeps the notes a short index that names longer detail files, which every turn opens when its task touches them', () => {
    // An agent reads a file the instructions name and skips one they do not (planning test, 2026-12-02).
    const opens = 'When the notes name a detail file for what your task touches, such as the art bible or the asset list, open it before working on that part.';
    const build = composeOpenPixoGamePrompt({ baseDir: '/g' });
    expect(build).toContain(opens);
    expect(build).toContain('Keep the file under about 60 lines as an index:');
    expect(build).toContain('put longer detail, such as the art bible, the asset list or notes for one screen, in its own file in the project and name that file in the notes with one line on what it holds');
    expect(build).not.toContain('Keep the file under about 60 lines, replace');
    const plan = composeOpenPixoGamePrompt({ baseDir: '/g', sessionMode: 'plan' });
    expect(plan).toContain(opens);
    expect(plan).not.toContain('as an index');
  });

  it('limits the UI fallback to English and Simplified Chinese without restricting conversation language', () => {
    const userInstructions = '日本語で回答してください。';
    for (const [locale, fallback] of [
      ['ja', 'en'], ['pt-BR', 'en'], ['fr', 'en'],
      ['zh-TW', 'zh-CN'], ['zh-Hant', 'zh-CN'], ['zh', 'zh-CN'],
    ]) {
      const prompt = composeOpenPixoGamePrompt({ locale, userInstructions });
      expect(prompt).toContain(`until they write in another language it is ${fallback === 'zh-CN' ? 'Simplified Chinese' : 'English'} (the UI locale is "${fallback}")`);
      expect(prompt).toContain("The user's language is the one they write in");
      expect(prompt).toContain(userInstructions);
      expect(prompt).toContain('Localize form copy to the conversation language');
    }
  });

  it('uses the game composer for managed projects without external metadata', () => {
    expect(composeOpenPixoGamePrompt({})).toContain('# OpenPixo game development workbench');
  });

  it('composes engine, game media and verification blocks in fixed order', () => {
    const prompt = composeOpenPixoGamePrompt({
       baseDir: '/games/phaser', engineProfile: PHASER_PROFILE ,
      projectInstructions: 'Project rule.',
    });
    const order = [
      '# OpenPixo game development workbench',
      GAME_ENGINE_BLOCK_HEADING,
      GAME_MEDIA_CONTRACT_HEADING,
      GAME_VERIFICATION_BLOCK_HEADING,
      '## Project instructions',    ].map((marker) => prompt.indexOf(marker));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(prompt).toContain('Phaser 3.80.1 (certain');
    expect(prompt).toContain('`public/assets`, `src/assets`');
    expect(prompt).toContain('`npm run build`');
    expect(prompt).toContain('media generate');
    expect(prompt).toContain('media wait <taskId>');
    expect(prompt).toContain('game verify --steps check,build,run --screenshot --json');
    expect(prompt).toContain('game playtest --preset <id> [--seed <n>] --json');
    expect(prompt).toContain('game playtest --list-presets --json');
    expect(prompt).toContain('move [x,y] (hover/aim), mouseDown [x,y], mouseUp [x,y], drag {from:[x,y],to:[x,y],durationMs:300}');
    expect(prompt).toContain('screenshots[].path');
    expect(prompt).not.toContain('Start an image project');
    expect(prompt).not.toContain('新建一个图片项目');
  });

  it('tells the agent to inspect the project when the engine is unknown', () => {
    const prompt = composeOpenPixoGamePrompt({ baseDir: '/games/x', mediaContractBlock: renderGameMediaGenerationContract() });
    expect(prompt).toContain("has not identified this project's engine");
    expect(prompt).toContain('No asset root is known');
    expect(prompt).toContain('media models --json');
  });

  it('uses isolated Godot input replay without asking the agent to modify the project or drive the desktop', () => {
    const godot = composeOpenPixoGamePrompt({ baseDir: '/g', engineProfile: { ...PHASER_PROFILE, engine: 'godot', importMetadata: 'godot-import' } });
    const engineBlock = godot.slice(godot.indexOf(GAME_ENGINE_BLOCK_HEADING), godot.indexOf('\n## ', godot.indexOf(GAME_ENGINE_BLOCK_HEADING) + 1));
    expect(engineBlock).toContain('game playtest');
    expect(engineBlock).toContain('--script');
    expect(engineBlock).toContain('--preset');
    expect(engineBlock).toContain('private copy');
    expect(engineBlock).toContain('30 fps');
    expect(engineBlock).toContain('system key presses');
    expect(godot).not.toMatch(/cannot send input to Godot|SCRIPT_UNSUPPORTED|autotest autoload|OS\.has_feature\("movie"\)/);
    // Web engines use the desktop capture host instead.
    const phaser = composeOpenPixoGamePrompt({ baseDir: '/g', engineProfile: PHASER_PROFILE });
    expect(phaser).not.toContain('- Playtest:');
  });

  it('suggests starter data only for matching tool-enabled builds, even with only a genre', () => {
    const setup = { gameSetup: { genre: 'farming' }, engineProfile: PHASER_PROFILE };
    const prompt = composeOpenPixoGamePrompt(setup);
    expect(prompt).toContain('Reuse compatible helpers for farming');
    expect(prompt).toContain('src/openpixo-content.json');
    for (const action of ['list', 'generate', 'validate', 'simulate', 'replace']) {
      expect(prompt).toContain(`game content ${action}`);
    }
    expect(prompt).toContain('original fileHash');
    const godot = { ...setup, engineProfile: { ...PHASER_PROFILE, engine: 'godot' as const } };
    expect(composeOpenPixoGamePrompt(godot)).not.toMatch(/game content list|src\/openpixo-view/);
    for (const input of [setup, godot]) {
      for (const restricted of [{ streamFormat: 'plain' as const }, { gamePlan: { status: 'planning' as const } }]) {
        expect(composeOpenPixoGamePrompt({ ...input, ...restricted })).not.toMatch(/game content list|src\/openpixo-view|--assert-genre|- Playtest:/);
      }
    }
    expect(composeOpenPixoGamePrompt({ ...setup, gameSetup: { genre: 'racing' } })).not.toContain('game content list');
    expect(composeOpenPixoGamePrompt({ ...setup, gameSetup: { genre: 'farming', architecture: { combat: 'auto' } } })).not.toContain('game content list');
  });

  it('states import sidecar rules per engine', () => {
    const unity = composeOpenPixoGamePrompt({ baseDir: '/u', engineProfile: { ...PHASER_PROFILE, engine: 'unity', importMetadata: 'unity-meta', assetRoots: ['Assets'] } });
    expect(unity).toContain('together with its `.meta`');
    const godot = renderGameMediaGenerationContract({ engineProfile: { ...PHASER_PROFILE, engine: 'godot', importMetadata: 'godot-import' } });
    expect(godot).toContain('Godot creates the `.import`');
  });

  it('keeps disabled media semantics on the game path', () => {
    const block = renderGameMediaGenerationContract({ mediaExecution: { mode: 'disabled' } });
    expect(block).toContain('disabled for this run');
    expect(block).toContain('这次运行关闭了媒体生成');
    expect(block).not.toContain('--output <project-relative path');
  });

  it('drops shell-only blocks for a text-only provider', () => {
    const prompt = composeOpenPixoGamePrompt({ baseDir: '/g', streamFormat: 'plain', mediaContractBlock: renderGameMediaGenerationContract() });
    expect(prompt).toContain(GAME_ENGINE_BLOCK_HEADING);
    expect(prompt).not.toContain(GAME_MEDIA_CONTRACT_HEADING);
    expect(prompt).not.toContain(GAME_VERIFICATION_BLOCK_HEADING);
  });

  it('recommends only current verified recipes and keeps unverified options in a separate catalogue', () => {
    const pending = { id: 'openpixo/pending', title: 'Pending', surface: 'image', category: 'character', verified: false };
    const verified = { ...pending, id: 'openpixo/verified', title: 'Verified', verified: true };
    const [recommended, inventory] = renderGameRecipesBlock([pending, verified]).split('Unverified catalogue entries');
    expect(recommended).toContain('openpixo/verified');
    expect(recommended).not.toContain('openpixo/pending');
    expect(inventory).toContain('openpixo/pending');
    expect(renderGameRecipesBlock([pending])).not.toContain('prefer the recipe');
    expect(renderGameRecipesBlock([pending])).not.toContain('Verified recipes');
  });

  it('lists recipes between game media and verification, truncated with a pointer to the catalogue', () => {
    const recipes = Array.from({ length: 24 }, (_, i) => ({ id: `openpixo/r${i}`, title: `Recipe ${i}`, surface: 'image', category: 'character', verified: i === 0 }));
    const block = renderGameRecipesBlock(recipes);
    expect(block).toContain('- `openpixo/r0` (image/character): Recipe 0');
    expect(block.split('\n').find(line => line.startsWith('- `openpixo/r0`'))).not.toContain('unverified');
    expect(block.split('Unverified catalogue entries')[1]).toContain('Recipe 1');
    expect(block).not.toContain('Recipes are tested pipelines');
    expect(block).toContain('openpixo/r21');
    expect(block).not.toContain('openpixo/r22');
    expect(block).toContain(`+2 more, see \`${PRODUCT_CLI_NAME} recipe list --json\``);
    expect(block).toContain('recipe adopt <runId> --candidate <candidateId>');
    expect(block).toContain('Never adopt blindly');
    expect(renderGameRecipesBlock([])).toBe('');
    expect(renderGameRecipesBlock(undefined)).toBe('');

    const prompt = composeOpenPixoGamePrompt({
       baseDir: '/games/phaser', engineProfile: PHASER_PROFILE ,
      recipes: recipes.slice(0, 2),
    });
    const order = [GAME_MEDIA_CONTRACT_HEADING, GAME_RECIPES_BLOCK_HEADING, GAME_VERIFICATION_BLOCK_HEADING].map((marker) => prompt.indexOf(marker));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(prompt).not.toContain('more, see');
    expect(composeOpenPixoGamePrompt({ baseDir: '/g' })).not.toContain(GAME_RECIPES_BLOCK_HEADING);
    expect(composeOpenPixoGamePrompt({ baseDir: '/g', streamFormat: 'plain', recipes })).not.toContain(GAME_RECIPES_BLOCK_HEADING);
  });
});

describe('media contract: what can really make art', () => {
  const emptyCatalog = { image: [], video: [], audioMusic: [], audioSpeech: [], audioSfx: [] };

  it('tells the user how to go on when spending credits needs their confirmation', () => {
    const block = renderGameMediaGenerationContract();
    const rule = block.split('\n').find(line => line.startsWith('- `confirm-in-app`'));
    expect(rule).toContain('only you can approve');
    expect(rule).toContain('只有你本人能确认');
    expect(rule).not.toMatch(/contact us|联系我们/);
    expect(rule).toContain('Set an art budget');
    expect(rule).toContain('美术预算');
  });

  it('tells the agent to stop, not retry, when the budget is used up, in both languages', () => {
    const block = renderGameMediaGenerationContract();
    const rule = block.split('\n').find(line => line.startsWith('- `raise-art-budget`'));
    expect(rule).toContain('do not dispatch again');
    expect(rule).toContain('You can raise the budget once this turn ends');
    expect(rule).toContain('这一轮结束后可以调高预算');
    expect(block).toContain('anything else: do not re-dispatch');
  });

  it('sends the budget figures as a per-turn note, not in the media contract', () => {
    const left = renderArtBudgetTurnNote({ limitCredits: 100, usedCredits: 12, remainingCredits: 88 });
    expect(left).toContain('12 of 100 credits used, 88 left');
    expect(left).not.toContain('raise-art-budget');
    const gone = renderArtBudgetTurnNote({ limitCredits: 100, usedCredits: 100, remainingCredits: 0 });
    expect(gone).toContain('100 of 100 credits used, 0 left');
    expect(gone).toContain('do not dispatch a model that spends credits');
    expect(gone).toContain('raise-art-budget');
    expect(renderGameMediaGenerationContract()).not.toContain('Art budget this turn');
  });

  it('says so plainly when no image model can run, so the agent does not try and fail', () => {
    const block = renderGameMediaGenerationContract({ modelCatalog: emptyCatalog });
    expect(block).toContain('- image: (none)');
    expect(block).toContain('No image model can run right now');
    expect(block).toContain('Do not call `media generate --surface image`');
    expect(block).toContain('No image generator is connected yet');
    expect(block).toContain('还没有连接图片生成器');
    expect(block).not.toContain('fal-ai/');
  });

  /*
   * 2026-11-10 beginner audit: a signed-in user with only credits was told to connect
   * Codex or an image API key, because the no-image rule knew nothing of credits.
   */
  it('points a signed-in user with no art budget yet at the budget, not at Codex', () => {
    const block = renderGameMediaGenerationContract({ modelCatalog: { ...emptyCatalog, artBudgetUnset: true } });
    const rule = block.slice(block.indexOf('**No image model can run right now**')).split('\n')[0];
    expect(block).toContain('- image: (none)');
    expect(rule).toContain('Do not call `media generate --surface image`');
    expect(rule).toContain('set an art budget');
    expect(rule).toContain('美术预算');
    expect(rule).not.toContain('Codex');
    expect(rule).not.toMatch(/\bfal\b/);
    expect(block).not.toContain('No image generator is connected yet');
    expect(block).not.toContain('还没有连接图片生成器');
  });

  it('says nothing of the kind when a model can run', () => {
    const block = renderGameMediaGenerationContract({
      modelCatalog: { ...emptyCatalog, image: ['codex-image'], defaultImageModel: 'codex-image' },
    });
    expect(block).toContain('- image: `codex-image`');
    expect(block).toContain('otherwise `codex-image`');
    expect(block).not.toContain('No image model can run right now');
  });

  it('names the Settings image pick as the default, or says why it could not be used', () => {
    const picked = renderGameMediaGenerationContract({
      modelCatalog: { ...emptyCatalog, image: ['codex-image', 'gpt-image-2'], defaultImageModel: 'gpt-image-2', defaultImageModelIsUserChoice: true },
    });
    expect(picked).toContain('otherwise `gpt-image-2`, the image model the user picked in Settings');
    for (const [reason, zh] of [['not-connected', '现在没连上'], ['needs-art-budget', '美术预算'], ['unknown-model', '这个版本里用不了']] as const) {
      const block = renderGameMediaGenerationContract({
        modelCatalog: { ...emptyCatalog, image: ['codex-image'], defaultImageModel: 'codex-image', unavailableImageChoice: { id: 'gpt-image-2', reason } },
      });
      expect(block).toContain('The user picked `gpt-image-2` in Settings as the image model, but it cannot run in this run');
      expect(block).toContain(zh);
      expect(block).toContain('otherwise `codex-image`.');
    }
  });

  it('advertises no passthrough ids, and keeps the no-registry path', () => {
    expect(renderGameMediaGenerationContract({ modelCatalog: { ...emptyCatalog, image: ['x'] } })).not.toContain('fal-ai/');
    expect(renderGameMediaGenerationContract()).toContain('media models --json');
  });
});

describe('game art decisions in the media contract', () => {
  it('distinguishes a saved style image from automatic reuse on tool-capable runs', () => {
    const prompt = composeOpenPixoGamePrompt({ baseDir: '/g' });
    expect(prompt).toContain('style get "$PIXO_PROJECT_ID" --json');
    expect(prompt).toContain('autoReference');
    expect(prompt).toContain('referenceImage');
    expect(prompt).toContain('Keep explicit subject images');
    expect(prompt).toContain('advisory');
    expect(prompt).toContain('--no-reference');
    expect(prompt).not.toContain('the host refuses one with neither');
    expect(composeOpenPixoGamePrompt({ baseDir: '/g', streamFormat: 'plain' })).not.toContain('autoReference');
  });

  it('lets the agent decide to generate art and pick a bounded size', () => {
    const block = renderGameMediaGenerationContract({ engineProfile: PHASER_PROFILE });
    expect(block).toContain(GAME_ART_DECISION_HEADING);
    expect(block).toContain('The user does not have to ask for "an image"');
    // A new game built from an approved plan confirms the list first (owner decision 2026-11-10).
    expect(block).toContain('In\na new game built from an approved plan, list what you will make first and wait\nfor the user\'s OK');
    expect(block).toContain('in any other project, make them on\nyour own');
    expect(block).toContain(`capped at\n${IMAGE_OUTPUT_MAX_EDGE} px`);
    expect(block).toContain('[--size <W>x<H> | --width <px> [--height <px>]] [--transparent | --background scene]');
    expect(block).toContain('| UI icon, item, pickup | 64-128, square | `--transparent` |');
    expect(block).toContain('do not describe a checkerboard');
    expect(block).toContain('assets/packs/<pack>/');
    expect(block).toContain('PACK.md');
    expect(block).toContain('STYLE_REFERENCE_CHOICE_REQUIRED');
    expect(block).not.toContain('Put exact needs in the prompt: pixel size');
    // The prompt carries the decision rules only on tool-capable runs.
    expect(composeOpenPixoGamePrompt({ baseDir: '/g' })).toContain(GAME_ART_DECISION_HEADING);
    expect(composeOpenPixoGamePrompt({ baseDir: '/g', streamFormat: 'plain' })).not.toContain(GAME_ART_DECISION_HEADING);
    expect(renderGameMediaGenerationContract({ mediaExecution: { mode: 'disabled' } })).not.toContain(GAME_ART_DECISION_HEADING);
  });
});

describe('the host CLI and the project folder', () => {
  /*
   * 2026-12-17 毒茶 run (D7). Antigravity compacts a long conversation to a verbatim
   * prefix of its first message (about 22k characters, then about 10k). The CLI form,
   * the skill index and the verify block sat later and were lost. The agent ran a bare
   * `pixo`, searched the disk for the CLI, hard-coded the checkout path from then on,
   * and packaged the game with OpenPixo's own electron.exe.
   */
  it('states the CLI form, where skills are and the project boundary near the top', () => {
    const prompt = composeOpenPixoGamePrompt({ baseDir: '/games/phaser', engineProfile: PHASER_PROFILE });
    const head = prompt.slice(0, prompt.indexOf('## Essential questions'));
    expect(head).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" <command>');
    expect(head).toContain('& $env:PIXO_NODE_BIN $env:PIXO_BIN <command>');
    expect(head).toContain('`pixo <command>`');
    expect(head).toContain('not on PATH');
    expect(head).toContain('.pixo-skills/');
    expect(head).toMatch(/exact version/);
    expect(head).toMatch(/outside the project folder/);
    expect(head).toMatch(/electron/);
    // Well inside the prefix the second compaction kept.
    expect(prompt.indexOf('outside the project folder')).toBeLessThan(8000);
  });

  it('leaves them out of runs that cannot run commands or edit', () => {
    for (const prompt of [
      composeOpenPixoGamePrompt({ baseDir: '/g', streamFormat: 'plain' }),
      composeOpenPixoGamePrompt({ baseDir: '/g', sessionMode: 'plan' }),
      composeOpenPixoGamePrompt({ baseDir: '/g', gamePlan: { status: 'planning' } }),
    ]) {
      expect(prompt).not.toContain('`pixo <command>`');
      expect(prompt).not.toMatch(/outside the project folder/);
    }
  });

  it('makes a desktop build of a web game declare its wrapper inside the project', () => {
    const block = renderGameSetupBlock({ release: { stores: ['steam'] } }, true, false, 'phaser');
    expect(block).toContain('desktop wrapper such as Electron');
    expect(block).toMatch(/devDependencies at an exact version/);
    expect(block).toMatch(/never OpenPixo's own copy/);
  });
});

describe('standing rules for a runtime that compacts the first message', () => {
  /*
   * Antigravity (agy 1.5.32 in the 2026-12-17 毒茶 run, 1.6.1 checked offline on
   * 2026-12-21) compacts a long conversation into a summary that keeps only a
   * prefix of each earlier user message: about 10k characters of OpenPixo's 98k
   * first message. Workspace rules sit in agy's system instruction, which the
   * compaction leaves alone, so these rules carry what a build cannot lose.
   */
  const SKILLS = renderProjectSkillIndex([
    { id: 'phaser-game-dev', name: 'Phaser game development', description: 'Build Phaser games.', triggers: ['phaser'], skillPath: '.pixo-skills/a1/phaser-game-dev/SKILL.md' },
    { id: 'publish-game', name: 'Publish a game', description: 'Share or package the game.', triggers: ['publish', 'exe'], skillPath: '.pixo-skills/b2/publish-game/SKILL.md' },
  ]);
  const INSTRUCTIONS = 'C:/data/agent-runtime/antigravity/standing-rules/p1/c1/openpixo-instructions.md';
  const bytes = (value: string) => new TextEncoder().encode(value).length;

  it('keeps the CLI form, the project boundary, verification and the skill paths on a build turn', () => {
    const rules = composeOpenPixoStandingRules({
      baseDir: 'C:/Games/Tea', engineProfile: PHASER_PROFILE, locale: 'zh-CN',
      instructionsPath: INSTRUCTIONS, skillIndex: SKILLS,
    });
    expect(rules).toContain(JSON.stringify(INSTRUCTIONS));
    expect(rules).toContain(JSON.stringify('C:/Games/Tea'));
    expect(rules).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" <command>');
    expect(rules).toContain('& $env:PIXO_NODE_BIN $env:PIXO_BIN <command>');
    expect(rules).toContain('not on PATH');
    expect(rules).toMatch(/outside the project folder/);
    expect(rules).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check --json');
    expect(rules).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check,build,run --screenshot --json');
    expect(rules).toMatch(/exited 0/);
    expect(rules).toContain('<question-form>');
    expect(rules).toContain('Simplified Chinese');
    // The skill index goes in verbatim and last, so agy's line-boundary cut would take skills, not rules.
    expect(rules.endsWith(SKILLS)).toBe(true);
    expect(rules).toContain('.pixo-skills/b2/publish-game/SKILL.md');
    // Small enough to send with every request: everything but the skill index.
    expect(bytes(rules) - bytes(SKILLS)).toBeLessThan(6000);
  });

  it('points at the sections a compaction drops instead of copying them', () => {
    const rules = composeOpenPixoStandingRules({ baseDir: '/g', instructionsPath: INSTRUCTIONS });
    expect(rules).toMatch(/compact/i);
    expect(rules).toContain(GAME_VERIFICATION_BLOCK_HEADING);
    expect(rules).toContain(GAME_MEDIA_CONTRACT_HEADING);
    expect(rules).not.toContain('## Project skills');
  });

  it('repeats the verify commands exactly as the Verification block gives them', () => {
    const rules = composeOpenPixoStandingRules({ baseDir: '/g', instructionsPath: INSTRUCTIONS });
    const commands = rules.split('\n').filter((line) => line.startsWith('"$PIXO_NODE_BIN" "$PIXO_BIN" game '));
    expect(commands.length).toBeGreaterThanOrEqual(3);
    for (const command of commands) expect(renderGameVerificationBlock()).toContain(command);
  });

  it('gives read-only turns no CLI or build rules but still says the run is read-only', () => {
    for (const input of [
      { baseDir: '/g', sessionMode: 'plan' as const },
      { baseDir: '/g', gamePlan: { status: 'planning' as const } },
    ]) {
      const rules = composeOpenPixoStandingRules({ ...input, instructionsPath: INSTRUCTIONS, skillIndex: SKILLS });
      expect(rules).toMatch(/read-only/);
      expect(rules).toContain(JSON.stringify(INSTRUCTIONS));
      expect(rules).toContain('<question-form>');
      expect(rules).not.toContain('`pixo <command>`');
      expect(rules).not.toContain('game verify');
      expect(rules).not.toMatch(/outside the project folder/);
    }
  });

  it('is empty for a text-only provider, which has no tools and no rules folder', () => {
    expect(composeOpenPixoStandingRules({ baseDir: '/g', streamFormat: 'plain', instructionsPath: INSTRUCTIONS })).toBe('');
  });

  it('cuts a long skill index on whole lines to stay under agy\'s per-file rule cap', () => {
    const many = renderProjectSkillIndex(Array.from({ length: 400 }, (_, i) => ({
      id: `skill-${i}`, name: `Skill ${i}`, description: 'A skill with a description long enough to add up over many lines.',
      triggers: ['one', 'two'], skillPath: `.pixo-skills/x${i}/skill-${i}/SKILL.md`,
    })));
    const rules = composeOpenPixoStandingRules({ baseDir: '/g', instructionsPath: INSTRUCTIONS, skillIndex: many });
    expect(bytes(rules)).toBeLessThanOrEqual(OPENPIXO_STANDING_RULES_MAX_BYTES);
    // agy truncates a rule file over 24,000 bytes; the cap leaves room for the frontmatter.
    expect(OPENPIXO_STANDING_RULES_MAX_BYTES).toBeLessThan(24_000);
    expect(rules).toContain('- "skill-0"');
    expect(rules).not.toContain('- "skill-399"');
    expect(rules).toMatch(/more skills/i);
    expect(rules).toContain(JSON.stringify(INSTRUCTIONS));
    for (const line of rules.split('\n').filter((l) => l.startsWith('- "skill-'))) expect(line).toMatch(/SKILL\.md"$/);
  });
});
