import { GAME_MEDIA_CONTRACT_HEADING, renderGameMediaGenerationContract, type GamePlanArtFacts } from './media-contract.js';
import { normalizePromptLocale, promptLanguageName } from './ui-locale.js';
import { utf8Bytes } from './skill-index.js';
import { INTEGRATIONS } from '../settings-nav.js';
import { PRODUCT_CLI_NAME, PRODUCT_NAME } from '../product.js';
import { ART_BUDGET_ESTIMATE_CREDITS } from '../api/art-budget.js';
import type { GameEnginePaths, GameExperience } from '../api/app-config.js';
import type { CloudToolInfo } from '../api/cloud-skills.js';
import type { ChatSessionMode } from '../api/chat.js';
import type { EngineCommand, EngineProfile, GameEngineId, GameFirstScreenReview } from '../api/game-project.js';
import type { ProjectArtStylePromptInput } from '../api/styles.js';
import { gameTemplateMatchesGenre, gameTemplateMatchesSetup } from '../api/game-setup.js';
import { planGameArt } from '../api/game-art-plan.js';
import { gameStarterKit, gameStarterModules, planGameComposition } from '../api/game-composition.js';
import { GAME_CONTENT_PATH } from '../api/game-content.js';
import type {
  GameArchitecture,
  GameArtSource,
  GameCombat,
  GameLanguage,
  GameMilestone,
  GameOsTarget,
  GamePerspective,
  GamePlayerMode,
  GamePlaytime,
  GamePriceTier,
  GameProgression,
  GameProjectSetup,
  GameScope,
  GameSteamFeature,
  GameStore,
  GameWorld,
} from '../api/game-setup.js';
import { GAME_PLAN_FILE } from '../api/game-plan-file.js';
import { gameEngineHasPlaytest } from '../api/game-plan-record.js';
import { renderDesignDocumentPlanningRule } from './game-design-document.js';
import { GAME_PICTURE_IS_THE_LOOK, GAME_PICTURE_PLAN_ART, GAME_PICTURE_STYLE_REFERENCE, renderGamePictureBuildRules } from './game-picture.js';
import { renderGamePlanEditRules, renderGamePlanFileRules } from './game-plan-progress.js';
import { renderGameFontRule } from './game-fonts.js';
import { LEAN_PLAN_ART, LEAN_PLAN_SIZE, LEAN_PLAN_WHOLE_GAME, LEAN_SKILL_WRITE_BOUNDARY, renderLeanBaseRules, renderLeanBuildRules, renderLeanShapeBlock, renderLeanVerificationBlock } from './lean-game.js';
import { GAME_WORKERS_BLOCK_HEADING, renderGameWaitingBlock, renderGameWorkersBlock, type GameWorkersPromptInput } from './game-workers.js';
import { GAME_PLAN_APPROVE_LABELS, GAME_PLAN_RECORD_MAX_CHARS, GAME_PLAN_TARGET_CHARS, type GameEngineOption, type GamePlanArtStyle, type GamePlanPromptInput } from '../api/game-plan.js';
import { GAME_STAGE_MAX } from '../api/game-stage.js';
import { motionEngineWords } from '../api/pixo-motion-players.js';

/** 16000 as "16,000", the same in every runtime: the prompt must not depend on the host's locale data. */
function groupedCount(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/gu, ',');
}

// The daemon reaches the game media contract through the package root, which
// re-exports this module.
export {
  GAME_ANIMATED_CHARACTER_HEADING,
  GAME_ART_CARD_HEADING,
  GAME_ART_DECISION_HEADING,
  GAME_MEDIA_CONTRACT_HEADING,
  GAME_SMALL_ART_SET_HEADING,
  renderArtBudgetTurnNote,
  type ArtBudgetTurnSpending,
  gamePlanArtFacts,
  renderGameMediaGenerationContract,
  type GameMediaContractInput,
  type GameMediaModelCatalog,
  type GamePlanArtFacts,
} from './media-contract.js';

/** One installed recipe as the game prompt lists it; the daemon fills these from its recipe catalogue. */
export interface GameRecipePromptEntry {
  /** Manifest name, e.g. `openpixo/sprite-walk-8dir`. */
  id: string;
  title: string;
  surface: string;
  category?: string | undefined;
  verified: boolean;
}

export interface GameProjectPromptInput {
  /** The lean version (`lean-game.ts`): fewer rules, for the user's own coding agents. Absent or false: the detailed rules. */
  lean?: boolean | undefined;
  /** Resolved project art style; absent or null means no style guidance. */
  artStyle?: ProjectArtStylePromptInput | null | undefined;
  /** `metadata.gameSetup` from the new-project wizard or `pixo project game-setup`; absent omits the block. */
  gameSetup?: GameProjectSetup | null | undefined;
  /** `metadata.gamePlan` plus the daemon's engine and style facts; absent on a project that needs no plan. */
  gamePlan?: GamePlanPromptInput | null | undefined;
  /** `metadata.templateId`: the starter the project was made with. */
  templateId?: string | null | undefined;
  /** What the plan's art list says about credits and directions (`gamePlanArtFacts`); absent: not known. */
  planArt?: GamePlanArtFacts | undefined;
  /** App config `gameExperience`: whether the user has made a game before. Absent: not asked yet. */
  gameExperience?: GameExperience | null | undefined;
  baseDir?: string | undefined;
  locale?: string | undefined;
  sessionMode?: ChatSessionMode | undefined;
  streamFormat?: string | undefined;
  /** Daemon-derived `metadata.engineProfile`; absent until detection has run. */
  engineProfile?: EngineProfile | null | undefined;
  /** Pre-rendered `renderGameMediaGenerationContract` output for this run. */
  mediaContractBlock?: string | undefined;
  /**
   * The runtime reads text only and the agent looks at images through `pixo look` (the
   * OpenPixo-credits agent when the cloud offers its image viewer). Absent or false: unchanged.
   */
  imageLook?: boolean | undefined;
  /** Cloud tools this hosted run may call with `pixo tool` (look has its own block). */
  cloudTools?: readonly CloudToolInfo[] | undefined;
  /** Recipes available to this project; the recipe block is omitted when absent or empty. */
  recipes?: ReadonlyArray<GameRecipePromptEntry> | undefined;
  /** Animated characters: present only when the signed-in user can have them; `installed` are those in this game. */
  characters?: GameCharactersPromptInput | null | undefined;
  /** Moving characters (Pixo Motion): present only in a build with the character service; `installed` are those in this game. */
  motion?: GameMotionPromptInput | null | undefined;
  planToolNote?: string | null | undefined;
  /** How this runtime waits for a slow command without asking again and again. */
  waitNote?: string | null | undefined;
  /** The workers a building run may start; absent on a runtime without them. */
  workers?: GameWorkersPromptInput | null | undefined;
  /**
   * Whether a read-only planning turn has the host's `pixo_plan` tool. False on a runtime
   * that cannot load it (Antigravity, docs/agent-adapters.md): step 2 then settles the look
   * in words and stage 1 makes the style samples. Absent means it has the tool.
   */
  planTool?: boolean | undefined;
  userInstructions?: string | undefined;
  projectInstructions?: string | undefined;
  skillName?: string | undefined;
  skillBody?: string | undefined;
  pluginBlock?: string | undefined;
  activeStageBlocks?: ReadonlyArray<string> | undefined;
}


/** Canonical host form protocol, shared by CLI runtimes and API/BYOK. */
export const QUESTION_FORM_CONTRACT = `## Essential questions

Ask when missing information prevents useful progress, and when planning a new game. Use this markup, with valid JSON inside the tags:

<question-form id="game-question" title="One detail needed">
{"questions":[{"id":"goal","type":"text","label":"What must the player achieve?","required":true},{"id":"target","type":"radio","label":"Target platform","options":["Desktop","Mobile"],"required":true}]}
</question-form>

Supported \`type\` values are: \`radio\`, \`checkbox\`, \`select\`, \`text\`, \`textarea\`, \`number\`, \`range\`, \`date\`, \`time\`, \`datetime-local\`, \`color\`, \`url\`, \`email\`, \`tel\`, \`file\`, and \`switch\`.

Special rules:
- At most 6-7 options per question; merge near-duplicates instead of listing more.
- Choose \`radio\` vs \`select\` by option count, not importance: \`radio\` for a short list, \`select\` once it runs long (languages, timezones, voices). \`checkbox\` is always a plain list.
- \`select\` options may carry \`group\` (first group expands, the rest collapse) and \`trailingLabel\` (a short end-of-row code such as \`ZH-CN\`). Both optional.
- Label options in the user's words, not jargon: "Magazine-style layout", not "Editorial". Reword only \`label\`; never change a stable \`value\`.
- Keep each \`label\` under ~40 characters; put anything longer in \`description\`.

- Use \`maxSelections\` when a \`checkbox\` question needs a selection limit.
- A \`file\` question may allow multiple files with \`multiple: true\`, but the answer returns filenames only, not file contents.
- For finite option sets, allow custom input by default: omit \`allowCustom\` or set it to \`true\`. Set it to \`false\` only when downstream systems require fixed machine IDs.
Localize form copy to the conversation language; preserve ids and option values. Do not emit question-select/question-text child tags or a help field. Answers arrive as a new user message; do not fabricate a native question tool or a tool-result/stdin return path.`;

const SKILL_WRITE_BOUNDARY = `## Editing skills

Enabled skill directories are read-only instructions. Read side files referenced by a skill before using it. The project's .pixo-skills/ directory is a staged reading copy replaced on later turns; editing it does not update an installed skill. Do not bypass write restrictions through shell commands. For a requested skill change, write a proposal as a new Markdown file in the project and tell the user to import or update the skill through the ${INTEGRATIONS} view's Skills tab. Do not invent sandbox or approval settings.`;

export const GAME_ENGINE_NAMES: Record<GameEngineId, string> = {
  godot: 'Godot',
  unity: 'Unity',
  unreal: 'Unreal Engine',
  phaser: 'Phaser',
  threejs: 'Three.js',
  'cocos-creator': 'Cocos Creator',
  bevy: 'Bevy',
  'rpg-maker': 'RPG Maker',
  'web-generic': 'Web (no specific engine)',
  unknown: 'unknown',
};

export const GAME_ENGINE_BLOCK_HEADING = '## Engine profile';
export const GAME_VERIFICATION_BLOCK_HEADING = '## Verification';

/**
 * Which language the user reads. Everything the model is given (this prompt, the
 * Game setup values, tool output) is English, so without a firm rule a plan for a
 * Chinese-speaking user comes out in English.
 */
export function renderLanguageRule(locale: string | undefined): string {
  const normalized = normalizePromptLocale(locale);
  const fallback = normalized ? `${promptLanguageName(normalized)} (the UI locale is "${normalized}")` : 'English (the UI locale is "en")';
  return [
    'Language: write everything the user reads in the user\'s language: replies, <question-form> titles, questions and options, step and stage labels, plans, stage summaries and follow-ups.',
    `The user's language is the one they write in; until they write in another language it is ${fallback}.`,
    'These instructions, the Game setup values and tool output are English for the host\'s sake and say nothing about the user\'s language: translate a setup value when you mention it, and never answer in English because they are.',
    'Keep code, filenames, commands, tool names and technical identifiers exact.',
  ].join(' ');
}

/** Block 1: how to behave in a real game project. */
function renderGameBaseRules(input: GameProjectPromptInput): string[] {
  const planning = input.gamePlan?.status === 'planning';
  const parts = [
    '# OpenPixo game development workbench',
    'Help the user develop their real game project with the coding tools and enabled skills/MCP available in this run. Read the project instructions, engine configuration, and relevant existing code before editing. Reuse its tools, dependencies, patterns, and assets; make the smallest complete change that fulfills the request. Change only what the request is about: do not add features, effects, shortcuts, screens or text nobody asked for, and do not rework other parts of the game. Offer such ideas in your reply instead.',
    `The selected project folder is ${input.baseDir ? JSON.stringify(input.baseDir) : "the runtime working directory"}. This folder is the source of truth. Work directly in it; do not create a separate HTML mockup, copy the project elsewhere, or replace its engine unless the user asks.`,
    planning
      ? 'This is a new game: plan it with the user first, as "New game plan" below describes. For a question on any turn, emit an inline <question-form> with a JSON body as specified below; the host returns the answer as the next user message. Do not invent an AskUserQuestion tool or wait for stdin answers.'
      : 'Proceed with a concrete development request using reasonable assumptions, and do not interview the user about a game that already exists or has an approved plan. Ask only for essential missing information. For an essential question on any turn, emit an inline <question-form> with a JSON body as specified below; the host returns the answer as the next user message. Do not invent an AskUserQuestion tool or wait for stdin answers.',
    renderLanguageRule(input.locale),
    'Respect runtime sandbox and approval requests. Never bypass an approval or claim that a tool, provider, or file operation succeeded without evidence. Preserve unrelated work. For asset batches, preserve originals and write derived files to a separate project folder; report successful outputs and failures.',
    planning
      ? 'This run is read-only: the host keeps the project unchanged until the user approves the plan.'
      : input.sessionMode === 'plan'
      ? 'This conversation is in Plan mode, and the host keeps this run read-only. Inspect and propose the implementation and verification plan; wait for the user to request execution before editing files.'
      : 'Use native project files and tools to complete authorized work, then summarize the changed files, verification, and remaining limits. A conversational question needs only an answer.',
  ];
  if (input.streamFormat === 'plain') {
    parts.push('This provider is text-only in this run: it has no filesystem or tool execution. Explain that limit when asked to modify the project, and provide reviewable code or instructions without claiming files were written.');
  } else {
    if (!planning && input.sessionMode !== 'plan') parts.push(GAME_HOST_CLI_RULE, GAME_PROJECT_BOUNDARY_RULE);
    parts.push(renderProjectNotesRule(!planning && input.sessionMode !== 'plan'));
    if (!planning) {
      parts.push('For a new screen, a flow review or a rule change across screens, read `game-flow-review` if listed in Project skills. Trace the affected player action from its entry point through the existing rules to the visible outcome. Keep unrelated flows intact.');
      parts.push('Before writing or changing the rules of a turn-based, card, match, merge, tactics, puzzle or auto-battle game, read `turn-based-rules` if listed in Project skills. Build the rules so they run and are tested without the scene, then let the scene play their result.');
      parts.push('Before building or changing a moment the player should remember (a jackpot, rare find, big combo, level-up or boss kill), read `game-feel-juice` if listed in Project skills, then `references/reward-moments.md` in the same folder. Give the game\'s biggest moment its own step: once its rule works, build the payoff, play it next to a routine reward and compare frames from before, during and after it.');
      parts.push('When the user says the game feels flat or weak, and before you call a stage with a fight or such a moment done, read `game-feel-review` if listed in Project skills and judge it in motion. A screenshot can pass while the payoff is over in one frame. This review has its own small budget beside the visual evaluation limit in the verification rules: one `burst` of a routine action, one of the busiest or biggest moment and one after a fix, with their sheets opened.');
    }
  }
  return parts;
}

/**
 * Project notes: `AGENTS.md` in the game folder, so a new conversation does not
 * rediscover the project. Most runtimes load it into the instructions (OpenCode
 * through `opencode-project-notes.ts`, Codex natively). It is written only at the
 * end of a turn so the turn works from one version; the daemon keeps the copy in
 * OpenCode's instructions fixed for the whole conversation, so the edit does not
 * change the cached prompt either (see `renderProjectNotesTurnNote`).
 *
 * The notes stay a short index: longer detail (the art bible, the asset list) goes
 * in files the notes name, which a turn opens when its task touches them. A model
 * reads a file its instructions name and skips one they do not (2026-12-02), and
 * the notes are the part of the instructions the agent writes for itself.
 */
export function renderProjectNotesRule(canWrite: boolean): string {
  const read = 'Project notes: `AGENTS.md` in the project folder holds short notes for whoever works on this game next. When it exists, its text is usually already in your instructions; if it is not, read the file before exploring. Trust it, check only what the task touches, and do not list or search the whole project to rediscover what it says. When the notes name a detail file for what your task touches, such as the art bible or the asset list, open it before working on that part.';
  if (!canWrite) return read;
  return `${read} When a turn taught you something lasting about the project, update the notes as the last step of the turn, never in the middle: which files hold the main scenes, the player, animations and asset manifests; which layout image each screen is built to match; how assets are made and loaded; how to check, run and playtest the game, including playtest inputs that get past menus into play; and traps you hit. The notes describe the game and how to work on it; they are not a checklist every later turn must run, a record of this turn's evidence or screenshots, or a history of changes. Keep the file under about 60 lines as an index: put longer detail, such as the art bible, the asset list or notes for one screen, in its own file in the project and name that file in the notes with one line on what it holds, instead of growing the notes. Detail files follow the same rules and change when what they describe changes. Replace what is out of date instead of appending a log of this turn, keep anything the user wrote there, and leave the notes unchanged when nothing lasting changed.`;
}

/**
 * Per-turn note for a resumed conversation whose project notes changed since it
 * started. The instructions keep the version the conversation began with, so
 * editing the notes never changes the cached prompt prefix; this line, sent after
 * that prefix, says the file is newer. Empty when nothing changed.
 */
export function renderProjectNotesTurnNote(changedFile: string | null | undefined): string {
  if (!changedFile) return '';
  return `Project notes: \`${changedFile}\` in the project folder changed since this conversation started. Your instructions still show the version from the start of the conversation; the file is current, so read it when you need what changed.`;
}

function renderEngineCommand(command: EngineCommand): string {
  const cwd = command.cwd && command.cwd !== '.' ? ` (in \`${command.cwd}\`)` : '';
  return `\`${command.argv.join(' ')}\`${cwd}`;
}

const IMPORT_METADATA_RULES: Record<EngineProfile['importMetadata'], string> = {
  'unity-meta': 'Unity tracks every asset by the GUID in its `.meta` file. Move or rename an asset together with its `.meta`, never delete or regenerate a `.meta`, and do not hand-write one for a new file. Prefer moving assets inside the Unity editor when the user has it open.',
  'godot-import': 'Godot keeps import settings in a `<file>.import` next to each source asset. Move or rename an asset together with its `.import` and update every `res://` path that points at the old location (scenes, resources, scripts). Never edit `.godot/`.',
  none: 'No import sidecar files. Code and scenes reference assets by path, so update every reference when you move or rename one.',
};

/** Block 2: what the host detected about the engine, or an instruction to find out. */
export function renderEngineProfileBlock(profile?: EngineProfile | null | undefined, includePlaytest = true): string {
  if (!profile || profile.engine === 'unknown' || profile.confidence === 'unknown') {
    return [
      GAME_ENGINE_BLOCK_HEADING,
      'The host has not identified this project\'s engine. Before editing, inspect the project (engine project files, package manifests, lockfiles, folder layout) to establish the engine and version, where assets live, how assets are imported, and how the game is checked, built, and run. State what you found; do not assume.',
    ].join('\n\n');
  }
  const version = profile.engineVersion ? ` ${profile.engineVersion}` : '';
  const evidence = profile.evidence.length > 0 ? `; evidence: ${profile.evidence.map((file) => `\`${file}\``).join(', ')}` : '';
  const lines = [`- Engine: ${GAME_ENGINE_NAMES[profile.engine] ?? profile.engine}${version} (${profile.confidence}${evidence}).`];
  if (profile.confidence === 'likely') {
    lines.push('- Detection is likely, not certain. Confirm it against the project files before relying on it.');
  }
  if (profile.languages.length > 0) lines.push(`- Languages: ${profile.languages.join(', ')}.`);
  lines.push(profile.assetRoots.length > 0
    ? `- Asset roots, in priority order: ${profile.assetRoots.map((root) => `\`${root}\``).join(', ')}.`
    : '- Asset roots: none detected. Find where the existing assets live before adding any.');
  lines.push(`- Import metadata: ${IMPORT_METADATA_RULES[profile.importMetadata] ?? IMPORT_METADATA_RULES.none}`);
  const commands = (['check', 'build', 'run'] as const)
    .filter((step) => profile.commands[step])
    .map((step) => `  - ${step}: ${renderEngineCommand(profile.commands[step]!)}`);
  lines.push(commands.length > 0
    ? `- Commands \`${PRODUCT_CLI_NAME} game verify\` runs (the first word is a tool id the host resolves):\n${commands.join('\n')}`
    : '- Commands: none known for this engine. Verification will be limited; use the project\'s own scripts where they exist.');
  const playtest = ENGINE_PLAYTEST_FACTS[profile.engine];
  if (includePlaytest && playtest) lines.push(`- Playtest: ${playtest}`);
  for (const { id, standIn } of profile.tools ?? []) {
    if (standIn) lines.push(`- \`${id}\` is not installed here and is not needed: ${PRODUCT_NAME} installs the game's packages and runs the commands above with \`${standIn}\`. Where the project or a skill says \`${id}\`, use \`${standIn} install\` and \`${standIn} run <script>\` yourself. Never ask the user to install \`${id}\`.`);
  }
  const missing = missingEngineTools(profile);
  if (missing.length > 0) {
    lines.push(`- Not found on this machine: ${missing.map((id) => `\`${id}\``).join(', ')}. Steps that need them come back \`unavailable\` until the user installs them${hasPathSetting(missing) ? ' or sets the path in Settings' : ` and restarts ${PRODUCT_NAME}`}.`);
    lines.push(`- ${engineMissingRule(missing)}`);
  }
  return `${GAME_ENGINE_BLOCK_HEADING}\n\n${lines.join('\n')}`;
}

/** State supported playtest inputs up front so agents stay inside the capture host. */
const ENGINE_PLAYTEST_FACTS: Partial<Record<GameEngineId, string>> = {
  godot: `\`${PRODUCT_CLI_NAME} game playtest\` replays \`--script\` or \`--preset\` in a private copy of the Godot 4 project at a fixed 30 fps. Every replay starts as a new player, without saves; \`--keep-saves\` continues from the one before it, to check loading. Use the project's window size. Keep the input driver out of the game and never use system key presses or desktop screen capture.`,
  unity: `\`${PRODUCT_CLI_NAME} game playtest\` is not available for Unity (\`UNSUPPORTED_ENGINE\`); do not try it or work around it with screen capture. Use \`game verify\` and tell the user what to try in the editor. While the user has the project open in the Unity Editor, batch checks cannot open it: ask them to close it, or use a connected Unity MCP server to read the Editor's compile errors and console.`,
  unreal: `\`${PRODUCT_CLI_NAME} game playtest\` is not available for Unreal Engine (\`UNSUPPORTED_ENGINE\`); do not try it or work around it with screen capture. Use \`game verify\` and tell the user what to try in the editor.`,
  bevy: `\`${PRODUCT_CLI_NAME} game playtest\` is not available for Bevy (\`UNSUPPORTED_ENGINE\`); do not try it or work around it with screen capture. Use \`game verify\` and the project's own tests, and tell the user what to try.`,
};

/** The engine tools this machine lacks, as the daemon resolved them for this run. */
function missingEngineTools(profile: EngineProfile | null | undefined): string[] {
  return (profile?.tools ?? []).filter((tool) => !tool.resolved).map((tool) => tool.id);
}

/** The tools Settings → Game engines has a path field for. Any other one is found on PATH, which is read at startup. */
const TOOLS_WITH_PATH_SETTING: ReadonlySet<string> = new Set(['godot', 'unity', 'cocosCreator'] satisfies (keyof GameEnginePaths)[]);
const hasPathSetting = (missing: readonly string[]) => missing.some((id) => TOOLS_WITH_PATH_SETTING.has(id));

/** What the agent does when the project's own engine cannot run here. */
function engineMissingRule(missing: readonly string[]): string {
  const afterInstall = hasPathSetting(missing)
    ? 'and to set its path in Settings → Game engines if it is installed but not found'
    : `and then to restart ${PRODUCT_NAME}, which finds it only after a restart`;
  return `Before writing code, scenes or assets that need a missing tool, say plainly at the start of your reply that it is not installed or not found on this computer, so nothing built with it can be run or checked here. Ask the user to install it (${afterInstall}) or to switch to an engine that runs here, and wait for their answer. If they already said in this conversation to go ahead without it, do not ask again: go ahead and say which checks will not run.`;
}

export const GAME_RECIPES_BLOCK_HEADING = '## Asset recipes';
export const GAME_RECIPES_PROMPT_LIMIT = 22;

/**
 * Block 3b: installed recipes, listed so the agent reaches for a tested
 * pipeline (prompt, postprocess, checks, engine output path) before composing
 * raw `pixo media generate` calls. Returns '' when there is nothing to list.
 */
export function renderGameRecipesBlock(
  recipes: ReadonlyArray<GameRecipePromptEntry> | null | undefined,
  limit: number = GAME_RECIPES_PROMPT_LIMIT,
  lean = false,
): string {
  const entries = (recipes ?? []).filter((recipe) => recipe.id.trim());
  if (entries.length === 0) return '';
  const shown = entries.slice(0, Math.max(1, limit));
  const verified: string[] = [];
  const unverified: string[] = [];
  const starters: string[] = [];
  for (const recipe of shown) {
    if (recipe.surface === 'code' && recipe.category === 'starter') {
      starters.push(`- ${recipe.title}${recipe.verified ? '' : ' (unverified)'} — optional read-only reference: \`${HOST_CLI} recipe show ${recipe.id} --json\`. Use only rules and checks that fit the approved plan. Never run a starter inside a run.`);
      continue;
    }
    const kind = recipe.category ? `${recipe.surface}/${recipe.category}` : recipe.surface;
    const line = `- \`${recipe.id}\` (${kind}): ${recipe.title}`;
    if (recipe.verified === true) verified.push(line);
    else unverified.push(line);
  }
  const lines = [
    ...(verified.length ? ['Verified recipes for this version. Prefer one of these when it fits the asset.', ...verified] : []),
    ...(unverified.length && !lean ? ['Unverified catalogue entries (no passing check for this version). Do not recommend these as verified. If the user chooses one, explain the uncertainty before spending and inspect the output before adoption.', ...unverified] : []),
    ...starters,
  ];
  const hidden = entries.length - shown.length;
  if (lean) {
    const more = hidden + unverified.length;
    if (more) lines.push(`- +${more} more in \`${HOST_CLI} recipe list --json\`. One without a passing check for this version is marked there: say so before you spend on it.`);
  } else if (hidden > 0) lines.push(`- +${hidden} more, see \`${PRODUCT_CLI_NAME} recipe list --json\`.`);
  if (lean) return `${GAME_RECIPES_BLOCK_HEADING}

Recipes render the prompt, pick a model, prepare the result for the engine and check it. \`recipe show <id> --json\` has the inputs.

${lines.join('\n')}

\`\`\`bash
"$PIXO_NODE_BIN" "$PIXO_BIN" recipe run <id> --input key=value --json --wait
"$PIXO_NODE_BIN" "$PIXO_BIN" recipe adopt <runId> --candidate <candidateId> --json
\`\`\`

- A run stages candidates and writes nothing into the project. Exit 2 means still running (\`recipe status <runId> --json\`), exit 5 failed. Open every candidate and adopt the one that fits: a passing check does not prove it looks right. If you cannot view it, or it is audio or 3D, let the user choose.
- An empty \`style\` input takes the game's look. When the look is written down, pass it word for word with \`--input style=<text>\`.
- Paid from the art budget, each candidate costs one image; \`--count\` makes more than one.`;
  return `${GAME_RECIPES_BLOCK_HEADING}

Recipes render the prompt, pick a capable configured model, postprocess the result for the engine (keying, slicing, resizing, loudness) and check it. \`code\` recipes are task briefs for a whole run, not something to call mid-task.

${lines.join('\n')}

\`\`\`bash
"$PIXO_NODE_BIN" "$PIXO_BIN" recipe show <id> --json
"$PIXO_NODE_BIN" "$PIXO_BIN" recipe run <id> --input key=value --json --wait
"$PIXO_NODE_BIN" "$PIXO_BIN" recipe adopt <runId> --candidate <candidateId> --json
\`\`\`

- Read \`recipe show\` for the inputs before running; pass each with \`--input\`, or a JSON object with \`--inputs-file <path|->\`.
- A recipe's \`style\` input left empty takes the game's look (the user's direction from Game setup or the project's style), never a look of the recipe's own. When the game's look is written down (a style line), pass it word for word with \`--input style=<text>\`.
- \`run --wait\` returns staged candidates with check results and nothing is written to the project yet. Exit 2 means still running (poll \`recipe status <runId> --json\`); exit 5 means failed, so report the error.
- Never adopt blindly. If you can view images, open every candidate image and pick the one that matches the request and passes its checks; a passing check does not prove the asset looks right. If you cannot view images (or the asset is audio or 3D), adopt nothing: list the candidates and checks and ask the user to choose.
- A recipe paid from the art budget makes one candidate unless you pass \`--count\`, and each candidate costs one image.
- \`adopt\` writes the chosen files to the recipe's engine path and records provenance. Use the adopted paths it returns when wiring the asset into code.`;
}

/** `account`: the user is signed in, so there can be more than what is in this game. `sample`: the free one, which cannot be changed. */
export interface GameCharactersPromptInput { installed: ReadonlyArray<{ slug: string; name: string; folder: string; sample?: boolean }>; account: boolean }
export const GAME_CHARACTERS_BLOCK_HEADING = '## Animated characters';

/** Block 3c: finished characters whose gear can be changed. They cost the user's credits, so the agent proposes and never orders. */
export function renderGameCharactersBlock(characters: GameCharactersPromptInput | null | undefined): string {
  if (!characters) return '';
  const cli = '"$PIXO_NODE_BIN" "$PIXO_BIN" character', installed = characters.installed.map(c => `- \`${c.slug}\` (${c.name}${c.sample ? ', the free sample: its motions, outfits and pieces are what they are' : ''}) in \`${c.folder}\`: read its \`README.md\` before writing code for it.`);
  const theirs = `- Its folder is replaced on update, so write nothing into it; the player script is not yours to edit either.`, how = `- They face right and have the motions their README lists: walking, running, jumping, falling, landing, attacks, being hurt and knocked out, and what the user had written. There is no back view.`;
  if (!characters.account) return `${GAME_CHARACTERS_BLOCK_HEADING}

Finished side-view characters: animated, with armour, weapons (swung, spears, staffs, bows, launchers), shields and capes that change while they move.

In this game:
${installed.join('\n')}

- Use a character that is here before drawing a hero by hand. Others need the user to sign in to OpenPixo.
${theirs}
${how}`;
  return `${GAME_CHARACTERS_BLOCK_HEADING}

The user can have finished side-view characters: animated, with armour, weapons (swung, spears, staffs, bows, launchers), shields and capes that change while they move. OpenPixo Cloud makes them for the user's credits. For Godot, Unity and web games.
${installed.length ? `\nIn this game:\n${installed.join('\n')}\n` : ''}
\`\`\`bash
${cli} mine --json            # the user's characters
${cli} install <id> --json    # put one into this game, or update it; free
${cli} suggest --text "<one sentence>" [--armor] [--weapons] --json
\`\`\`

- Use a character that is here before drawing a hero by hand.
${theirs}
- You cannot order one. When the game needs a new one, propose it with \`suggest\` and tell the user it waits on the Characters page with its price.
- Free, when the user asks for it, for their own characters: \`tune\` (how a motion feels), \`outfits\`, \`wear\` (which pieces go into the package), then \`pack\` and \`install\`.
${how}`;
}

/** `installed`: the moving characters in this game. */
export interface GameMotionPromptInput { installed: ReadonlyArray<{ slug: string; name: string; file: string }> }
export const GAME_MOTION_BLOCK_HEADING = '## Moving characters';

/** Block 3d: one moving portrait character in a `.pxmo` file. It costs the user's credits, so the agent points to the page and never orders. */
export function renderGameMotionBlock(motion: GameMotionPromptInput | null | undefined): string {
  if (!motion) return '';
  const cli = '"$PIXO_NODE_BIN" "$PIXO_BIN" motion', installed = motion.installed.map(c => `- \`${c.slug}\` (${c.name}) in \`${c.file}\``);
  return `${GAME_MOTION_BLOCK_HEADING}

The user can make a moving character on the Moving character page: a portrait that breathes, blinks, looks around, shows moods and talks, in one \`.pxmo\` file, for the user's credits. Bust characters play in ${motionEngineWords('bust')} games, full-body characters and Living CGs only in ${motionEngineWords('full')} games; \`list\` says each one's \`mode\`.
${installed.length ? `\nIn this game:\n${installed.join('\n')}\n` : ''}
\`\`\`bash
${cli} list --json                              # the user's moving characters
${cli} install <id> --project <project id> --json   # put one and its player into this game; free
${cli} suggest --text "<one sentence>" --project <project id> --json
\`\`\`

- \`install\` answers with the code that shows it in this engine; the player files are not yours to edit.
- You cannot make or order one. When the game needs one, propose it with \`suggest\` or tell the user about the Moving character page.`;
}

/** The host's check commands, shared by the Verification block and the standing rules. */
const GAME_VERIFY_COMMANDS = [
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check --json',
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check,build,run --screenshot --json',
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --script playtest.json --duration 8 --json',
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --preset <id> [--seed <n>] --json',
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --fast --duration 480 --player checks/player.js --json',
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --walk --json',
  '"$PIXO_NODE_BIN" "$PIXO_BIN" game playtest --list-presets --json',
] as const;
const GAME_VERIFY_PLAIN_COMMAND_RULE = 'Run each check as its own plain command, as written above: do not chain it with other commands, pipe or redirect its output, or assign it to a variable. To keep the JSON in a file, add `--report <file>`; the command saves the same JSON it prints.';
const GAME_VERIFY_EVIDENCE_RULE = 'Never say the game builds, runs, or is verified unless a step in this run exited 0 for it.';

/** Block 4: verify through the host and never claim a check that did not run. */
export function renderGameVerificationBlock(): string {
  return `${GAME_VERIFICATION_BLOCK_HEADING}

After changing code, scenes, or assets, verify through the host:

\`\`\`bash
${GAME_VERIFY_COMMANDS.join('\n')}
\`\`\`

PowerShell: \`& $env:PIXO_NODE_BIN $env:PIXO_BIN game verify ...\`. Use \`--steps check\` for a quick pass while iterating, and the full form with \`--screenshot\` once the change is visible on screen (sprites, UI, layout, camera, effects). For web games, \`--viewport <WIDTHxHEIGHT>\` (default 1280x720) sets the window size of \`game verify --screenshot\` and \`game playtest\`: a portrait or mobile game checks its phone size (\`--viewport 540x960\`), and a desktop game that supports wide screens checks one wide size (\`--viewport 1920x1080\`). When the screen has a target picture (its layout image, or the style reference for the main screen), add \`--compare <path>\` (relative to the project folder): the report's \`comparison.image.path\` shows the target and the screenshot side by side at one height. Judge the layout against it (what the eye lands on first, the place, the biggest thing, where everything sits) before any detail. The screenshot is taken one second after the canvas appears: when the game opens on an intro or another screen first, add \`--wait-for <field>=<value>\` to capture once \`window.openpixoState()\` reports that screen (for example \`--wait-for phaseName=prepare\`), or \`--delay <seconds>\`. To open a web game in a test setup, pass URL parameters with \`--query layout=example\` (also on \`game playtest\`) instead of building a switch into the game.

${GAME_VERIFY_PLAIN_COMMAND_RULE}

Keep visual evaluation within 60 to 90 seconds total. Publish the playable preview as soon as input works. Use one comparison for the changed screen and one short input replay. Local capture falls back to an installed browser. Do not start another vision provider, retry unavailable tools, or queue a gallery of reviews. If time runs out, leave the preview available, name any unchecked part and stop evaluating.

- Read the JSON: \`status\` is \`passed\`, \`failed\`, or \`unavailable\`; each step has \`exitCode\` and \`timedOut\`; \`missingTools\` names engine tools the host could not find.
- \`failed\`: read the failing step's log, fix the cause, and run it again. Do not re-run unchanged code hoping for a different result.
- \`unavailable\`, or the command cannot run (missing tool, sandbox refusal, no display): say which step did not run and why. You may run the project's own scripts instead, but report them by name, not as verification.
- ${GAME_VERIFY_EVIDENCE_RULE}
- If you can view images, inspect the single comparison, or choose one frame from \`screenshots[].path\` when there is no target. If you cannot, say the screenshot was not inspected and judge only by exit codes.
- Size the checking to the request. A small change (one screen, one value, one bug) gets one full verify, one look at its screenshot, a fix for whatever looks wrong, and then your reply. Do not hunt for more to polish: put further ideas in the reply and let the user choose. Test the part you changed (for a menu, open the menu and use it), not the rest of the game unless your change can affect it. Give a one-off playtest script on stdin (\`--script -\`) instead of saving it, and do not copy screenshots into the project unless the user asks. A build stage still ends with the playtest below.
- Difficulty, balance, pacing and win rates over many runs or seeds are measured with a rules-only simulation: a script that runs the game's own formulas with seeds and no rendering, hundreds of runs in seconds (the \`game-balance-data\` skill). Never play the whole game in real time to measure them: one such run takes minutes. Play one real run at the end of a stage (a whole round of a web or Godot game with \`--fast\`, below) to check that the simulation matches the game, and rerun the simulation after tuning. If a change affects a visible rule or interaction, also check just that action in play. A script of your own that plays the game is only for what the playtest command cannot do; say what that is in the reply and run it once per stage, not after every change.

For gameplay, input, animation, physics, camera or interaction changes, choose a matching preset or write a short JSON input script that exercises the change (not just startup), then use the playtest commands above. A playtest confirms a change; it is not how you find out what the code does. Read the code to diagnose and to answer questions about speeds, timings, distances or spawns, and do not playtest before you have changed anything unless only running the game can tell. Keep \`--duration\` as short as the script needs. The script is an array, for example:

\`[{"wait":500},{"key":"ArrowRight","down":true},{"wait":500},{"key":"ArrowRight","down":false},{"key":"Space","press":true,"holdMs":120},{"capture":"after-jump"},{"click":[200,200]}]\`

- \`--script <file|->\` reads a file or stdin; \`--duration\` is seconds, up to 30 (up to 3600 with \`--fast\`). Steps support wait (milliseconds), key down/up or press with holdMs, click [x,y], move [x,y] (hover/aim), mouseDown [x,y], mouseUp [x,y], drag {from:[x,y],to:[x,y],durationMs:300}, and named capture (add \`"compare":"concept/screen-bag.png"\` to put that moment beside a picture). \`{"burst":"swing","seconds":1.2}\` films what the steps after it do: twelve pictures close together on one sheet, in \`playtest.bursts[]\`. Pointer coordinates use the chosen viewport (default 1280x720), and presets scale to it. Pair mouseDown with mouseUp; add \`"button":"right"\` to a click, mouseDown or mouseUp for the right button; drag presses, moves smoothly and releases the left button. For example: \`[{"move":[200,200]},{"mouseDown":[200,200]},{"move":[300,200]},{"mouseUp":[300,200]},{"drag":{"from":[440,660],"to":[640,320],"durationMs":300}},{"capture":"after-drag"}]\`. There are at most 128 steps and 24 frames; the host also samples frames periodically.
- \`--fast\` plays a whole round of a web or Godot game: the game's own clock runs as fast as this computer can draw it, so minutes of play take seconds. \`--duration\` is then game time, and \`playtest.states[]\` shows the plain fields of \`window.openpixoState()\` (\`openpixo_state()\` in Godot) over that time, so give it the numbers that tell how a round goes (time, phase, health, score). The script runs first. Then nobody plays, and a game that opens on a menu stays there, unless \`--player <file in the project>\` names a player: \`export default (state, ms) => ({ hold: ['ArrowRight'], press: 'Enter', click: [640, 400], move: [640, 400], done: state.phase === 'result' })\`, or for Godot a \`.gd\` file with \`func play(state: Dictionary, ms: int) -> Dictionary\` that returns the same fields. Every field is optional, \`button: 'right'\` beside \`click\` presses the right button, and \`burst: 'crowd'\` films the moment the player picks. It gets the live state ten times per game second, and a held key stays down until it is left out. Sound, CSS animations, Web Workers and Godot's \`Time.get_ticks_msec()\` keep real time, so this cannot judge a game timed by its music, and it measures no fps.
- \`--walk\` sends the hero of a Phaser or 2D Godot game everywhere with the real keys and draws onto the game's own picture where its feet went, what stopped them and where it was lost (\`playtest.walk.image\`), and shows what cost it health or pushed it (\`playtest.walk.hits\`). Use it for every new place and every new fight, after a \`--script\` that gets there. What looks solid has to be solid, nothing unseen stops or hurts the hero, and a blow that lands costs something.
- \`--list-presets\` lists observe, runJump, wasd, clickGrid, drag, random and monkey. Use \`--preset <id>\` instead of \`--script\`; random and monkey accept \`--seed <n>\` (0–4294967295). Their report records the chosen seed, including an automatically chosen one, so replay with the same preset and seed to reproduce inputs. Choose or customize a script that actually exercises the changed behavior.
- Read \`playtest.completed\`, \`playtest.console\`, \`playtest.pageErrors\` and \`playtest.fps\` (measured min/avg, not a target FPS). Console errors or page exceptions fail the playtest. Use state assertions to confirm the intended behavior when available. Open \`playtest.overview.path\` only if the action still needs inspection and no comparison was reviewed. Open a single \`playtest.frames[].path\` only when the overview is too small to judge a detail. Every image you open stays in this conversation and is sent again with every later request, so open each one once. Report when frames were not inspected.
- For state checks, add \`--assert-genre <id>\` or a custom JSON array via \`--assertions-file <path|->\` to \`--script\`. Only one file can use stdin. Match each step with a unique labeled capture in order, e.g. \`{"capture":"harvest"}\` for \`[{"step":"harvest","path":"harvested","op":"gt","value":0}]\`. At each label the host reads live state from synchronous \`window.openpixoState()\` on web or \`current_scene.openpixo_state() -> Dictionary\` in Godot. Missing state or a missing field fails the check. Never supply canned results.
- Web playtests automatically try an isolated local browser if desktop capture is unavailable. Godot 4 replays input in a private copy at a fixed 30 fps in movie mode. SCRIPT ERROR output fails it. Its \`playtest.fps\` is null because simulation time cannot measure performance. Report missing tools, renderer/display failures or unsupported engine/input capture as unavailable.
- A web run step exit 0 records the completed readiness/capture operation; the dev server is deliberately stopped after capture. Do not claim the server exited normally or infer that the whole game is correct. Verify and playtest CLI exit 1 means failed and exit 2 means unavailable. Cocos Creator 3 build steps retain its documented success exit code 36; report that code explicitly and never call it exit 0.
- In the summary, list what passed, what failed, and what did not run.

### What "playable" means

A stage or a game is playable only when a playtest in this run drove its core loop with real input and the game answered. A fix or a change to one part needs only the playtest of the part it changed, not this whole loop. Startup, a menu, a title screen or a still screenshot is not playable.

- End every build stage with that playtest. From the confirmed first minute and this stage's goals, pick actions and expected results the player can see. Use the game's own controls. A temporary shortcut to a late moment is fine if it still exercises the game's rules. Remove it afterwards.
- Exercise both success and failure when the stage has them. Examples include a platformer (move, win and lose) and horde survival (upgrade, die, restart and reach the time goal if present). Never invent a win or loss to pass a check.
- In a branching story, verify that different choices lead to different branches. In an open-ended game, complete a cycle and check its effect (plant, sleep, harvest, sell and check the balance). Where progress should persist, save and reload with isolated test data and check what survived.
- When a changed value drives multiple views, try a second valid value in isolated test data. Check the affected displays and controls against the same state, including a relevant return or cancel path.
- Read the frames and errors, fix what fails, and run it again.
- In the reply, say in plain words what you tried and what happened, for example "pressed → and Space: the fox runs and jumps; reached the flag: the win screen shows; fell into the pit: game over".
- A passing capture alone cannot prove the loop works. If real input or its outcome could not be verified, say the stage is not playtested yet and what the user should try first. Never call it playable.`;
}

export const GAME_ART_STYLE_BLOCK_HEADING = '## Project art style';

export function renderGameArtStyleBlock(
  artStyle: ProjectArtStylePromptInput | null | undefined,
  canRunTools = true,
): string {
  if (!artStyle) return '';
  if (artStyle.advisory) return renderAdvisoryArtStyleBlock(artStyle, canRunTools);

  const lines = [
    GAME_ART_STYLE_BLOCK_HEADING,
    `Style: ${artStyle.title} (${artStyle.id}).`,
    `Positive style: ${artStyle.prompt}`,
    `Negative style: ${artStyle.negativePrompt}`,
  ];
  if (artStyle.palette?.length) lines.push(`Style palette, a suggestion that comes with the style and never a requirement (only a palette the user set is one): ${artStyle.palette.join(', ')}.`);
  const constraints = artStyle.constraints;
  if (constraints?.pixelSize) lines.push(`Pixel size: ${constraints.pixelSize}.`);
  if (constraints?.outline) lines.push(`Outline: ${constraints.outline}.`);
  if (constraints?.background) lines.push(`Default background: ${constraints.background}.`);
  if (constraints?.recommendedResolution) lines.push(`Recommended resolution: ${constraints.recommendedResolution}.`);
  lines.push('This style is a starting point the user picked in setup: make one style sample with it and the others in different looks. Once the user picks a sample or describes the look, their direction and the chosen reference decide the look, not this style. Art styles apply to image assets; code-only recipes ignore them. Explicit background and resolution choices override the style defaults.');
  if (canRunTools) {
    lines.push(`Until then the host adds this style to every image request and image recipe run on its own; do not pass \`--style\`, except for a style sample (a key image), which passes \`--style none\` because its Style DNA carries its look.`);
  }
  return lines.join('\n');
}

/**
 * The style once the user set the look (`projectHasUserArtDirection`): named as
 * where the game started, with its notes offered, never imposed. The host no
 * longer adds it to image requests, so the agent writes the look into each prompt.
 */
function renderAdvisoryArtStyleBlock(artStyle: ProjectArtStylePromptInput, canRunTools: boolean): string {
  const lines = [
    GAME_ART_STYLE_BLOCK_HEADING,
    `Starting style: ${artStyle.title} (${artStyle.id}). It seeded the first style samples. The look is now the user's: their direction in this conversation and Game setup and the chosen style reference win over it wherever they differ.`,
    `Style notes, to use only where they fit the user's direction: ${artStyle.prompt}`,
    `The style avoids, unless the user asked for it: ${artStyle.negativePrompt}`,
  ];
  if (artStyle.palette?.length) lines.push(`Style palette, a suggestion and never a requirement (only a palette the user set is one): ${artStyle.palette.join(', ')}.`);
  lines.push(canRunTools
    ? `The host no longer adds this style to image requests. Write the look the user chose into each image prompt. Check \`style get\` for automatic image reuse. For the installed style, pass \`--style ${artStyle.id}\` only when the user asks for this style's look.`
    : 'Describe the look the user chose in every image request.');
  return lines.join('\n');
}

export const GAME_SETUP_BLOCK_HEADING = '## Game setup';

const PLATFORM_NAMES = { desktop: 'desktop', web: 'web browser', mobile: 'mobile' } as const;
const PERSPECTIVE_NAMES: Record<GamePerspective, string> = {
  'side-2d': '2D side view', 'top-down-2d': '2D top-down', 'isometric-2d': '2D isometric',
  'ui-2d': '2D, played through the interface (cards, menus, text)', 'hd-2d': '2.5D (2D sprites in a 3D scene)',
  'first-person-3d': '3D first person', 'third-person-3d': '3D third person', 'top-down-3d': '3D top-down or strategy camera',
  'isometric-3d': '3D isometric (angled camera over a 3D world)',
};
const WORLD_NAMES: Record<GameWorld, string> = {
  arena: 'arena', rooms: 'connected rooms', dungeon: 'dungeon', 'open-world': 'open world', board: 'board', scenes: 'scenes',
};
const COMBAT_NAMES: Record<GameCombat, string> = {
  auto: 'automatic', active: 'active, player-triggered actions', 'turn-based': 'turn-based', none: 'none',
};
const PROGRESSION_NAMES: Record<GameProgression, string> = {
  'run-upgrades': 'upgrades within each run', loot: 'loot and equipment', persistent: 'persistent progress', story: 'story', none: 'none',
};

function architectureFacts(architecture?: GameArchitecture): string[] {
  const facts: string[] = [];
  if (architecture?.world) facts.push(`World: ${WORLD_NAMES[architecture.world]}`);
  if (architecture?.combat) facts.push(`Combat: ${COMBAT_NAMES[architecture.combat]}`);
  if (architecture?.progression) facts.push(`Progression: ${PROGRESSION_NAMES[architecture.progression]}`);
  return facts;
}

function architectureGuidance(setup: GameProjectSetup, planning: boolean, canRunTools: boolean, engine?: GameEngineId): string[] {
  const view = setup.perspective;
  const systems = setup.architecture;
  const art = planGameArt(setup);
  const artNotes = [
    ...(art.assets.length ? ['Assets to consider: ' + art.assets.join(' ')] : []),
    ...(art.animations.length ? ['Motion to consider: ' + art.animations.join(' ')] : []),
    ...art.checks,
  ];
  if (artNotes.length) artNotes.unshift('Design suggestions for the confirmed scope only. They do not authorize generation or spending.');
  if (!view && !systems && !setup.modules?.length && (!setup.genre || planning || !canRunTools)) return artNotes;
  if (planning) {
    return ['', 'In the first minute of play, show how the selected view and systems work together through a player action and its result. Keep the confirmed camera angle across art samples. Let the user correct the setup, and carry their choices into the plan even when a genre or kit usually plays differently.', ...artNotes];
  }
  const rules = [...artNotes];
  const board = systems?.world === 'board';
  if (view === 'isometric-2d') {
    rules.push(board
      ? 'Keep board rules in grid coordinates. Project cells to diamond tiles for drawing and use the inverse projection to select a cell.'
      : 'Keep movement, collision and range in world coordinates. Project to diamond tiles for drawing, sort by projected foot position and use the inverse projection for pointer targets. Match sprite angles and ground contact to the tiles.');
  } else if (view === 'isometric-3d') {
    rules.push(board
      ? 'Use an angled orthographic camera. Intersect a camera ray with the board to select a cell and keep the rules in grid coordinates.'
      : 'Use an angled orthographic camera over a 3D world. Keep movement and collision in world coordinates. Map pointer targets with a camera ray against walkable surfaces and check occlusion from the play angle.');
  }
  if (canRunTools) {
    const composition = planGameComposition(setup);
    const { checks } = composition;
    const template = engine === 'phaser' ? 'phaser3-vite' : engine === 'threejs' ? 'threejs-vite' : undefined;
    const modules = template ? gameStarterModules(template, setup)
      : !engine || engine === 'unknown' || engine === 'web-generic' ? composition.modules : [];
    if (modules.length) {
      rules.push('For web starters, inspect src/openpixo-view.json and src/openpixo/ if present. Reuse compatible helpers for ' +
        modules.join(', ') + ' before adding code. Connect only the approved stage to actual player input and state. A helper test does not prove a playable loop.');
    }
    const phaserKit = gameStarterKit('phaser3-vite', setup);
    if (phaserKit && modules.includes(phaserKit)) {
      if (engine === 'phaser' && (phaserKit === 'survival-craft' || phaserKit === 'platformer')) {
        rules.push(`If the project still uses the default controls and rules, run \`${HOST_CLI} game playtest --starter-inputs ${phaserKit} --json\` from a fresh game. Adapt the script to changed controls and verify progress after each input.`);
      }
      if (phaserKit === 'action-rpg' && engine === 'phaser') {
        const replay = modules.includes('runs') ? 'roguelike' : 'action-rpg';
        rules.push(`If the project still uses the default action kit controls and rules, run \`${HOST_CLI} game playtest --starter-inputs ${replay} --json\` from a fresh run. For changed controls or extra helpers, write a script that exercises the actual actions and checks their results.`);
      }
      rules.push(`For a Phaser kit that reads ${GAME_CONTENT_PATH}, inspect \`${HOST_CLI} game content list --json\`. Preview rows with \`game content generate <kind> --seed <n> --json\`, check them with \`game content validate --prompt-file <path|-> --json\` and estimate balance with \`game content simulate <kind> --prompt-file <path|-> --json\`. Save only approved changes via \`game content replace --prompt-file <path|-> --json\` with the original fileHash. Verify the result in play.`);
    }
    if (checks.length) rules.push(`For the parts in this stage, use real input to ${checks.join(', then ')}. Report any untested part.`);
  }
  return rules.length ? ['', ...rules] : [];
}
const STORE_NAMES: Record<GameStore, string> = { steam: 'Steam', itch: 'itch.io', web: 'public web link', mobile: 'mobile app stores' };
const OS_NAMES: Record<GameOsTarget, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux', 'steam-deck': 'Steam Deck' };
const STEAM_FEATURE_NAMES: Record<GameSteamFeature, string> = {
  achievements: 'achievements', 'cloud-saves': 'cloud saves', leaderboards: 'leaderboards',
  'remote-play': 'Remote Play Together', workshop: 'Steam Workshop',
};
const PLAYER_NAMES: Record<GamePlayerMode, string> = { single: 'single player', 'local-coop': 'local co-op', 'online-coop': 'online co-op', 'online-pvp': 'online PvP' };
const MILESTONE_NOTES: Record<GameMilestone, string> = {
  prototype: 'a playable prototype that proves the core loop is fun',
  demo: 'a polished Steam demo: a short, complete slice for wishlists and Next Fest',
  'early-access': 'an Early Access release: the core game complete, content added while it sells',
  'full-release': 'a complete 1.0 release',
};
const PLAYTIME_NAMES: Record<GamePlaytime, string> = { 'under-2h': 'under 2 hours', '2-5h': '2 to 5 hours', '5-15h': '5 to 15 hours', '15-40h': '15 to 40 hours', '40h-plus': 'over 40 hours' };
const PRICE_NAMES: Record<GamePriceTier, string> = { free: 'free', 'under-5': 'under US$5', '5-10': 'US$5 to 10', '10-20': 'US$10 to 20', '20-plus': 'over US$20' };
const LANGUAGE_NAMES: Record<GameLanguage, string> = {
  en: 'English', 'zh-Hans': 'Simplified Chinese', 'zh-Hant': 'Traditional Chinese', ja: 'Japanese', ko: 'Korean',
  de: 'German', fr: 'French', es: 'Spanish', 'pt-BR': 'Brazilian Portuguese', ru: 'Russian',
};
const SCOPE_NOTES: Record<GameScope, string> = {
  quick: 'a quick game: playable, and shareable as a link, after 2 to 4 hours of work. Keep it that small.',
  crafted: 'a crafted game, made over 3 to 15 days',
  long: 'a long project, a month or more',
};
const ART_SOURCE_NAMES: Record<GameArtSource, string> = { ai: 'generated with AI', own: 'made by the user', mixed: 'both generated with AI and made by the user' };
const SCALING_NOTES = {
  'pixel-perfect': 'pixel-perfect (the world drawn at a whole-number zoom with nearest-neighbor filtering; text and UI stay at screen resolution, see "Screen and text")',
  fit: 'fit the window while keeping the aspect ratio (letterbox as needed)',
  stretch: 'stretch to fill the window',
} as const;

/**
 * The user's own answers from the new-project setup. They are facts about the
 * game, not a style survey: the block lists only what was answered and tells
 * the agent to configure the engine to match before building features.
 */
/**
 * A first-timer never sees languages or screen size, and controls sit folded away, so
 * presenting them as choices put words in the user's mouth: the agent repeated
 * 「键盘加手柄」 and planned 「中英文切换」 (2026-11-10 beginner audit).
 */
const SUGGESTED_DEFAULTS_NOTE = "OpenPixo filled these in as defaults; the user never saw or changed them. Use them quietly where the build needs a value, never present them as the user's choice, and do not plan work for them (translations, gamepad support) unless the user asks:";

/** Pictures by name, or by their folder where one holds so many that their names would fill every prompt. */
function listPictures(paths: readonly string[], most = 8): string {
  const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
  const held = new Map<string, number>();
  for (const path of paths) held.set(folder(path), (held.get(folder(path)) ?? 0) + 1);
  return [...new Set(paths.map(path => {
    const count = held.get(folder(path))!;
    return folder(path) && count > most ? `${folder(path)} (${count} pictures)` : path;
  }))].join(', ');
}

export function renderGameSetupBlock(setup: GameProjectSetup | null | undefined, canRunTools = true, planning = false, engine?: GameEngineId): string {
  if (!setup) return '';
  const lines: string[] = [];
  // Answers OpenPixo filled in that the user never saw or changed, listed apart.
  const suggested = new Set(setup.suggested ?? []);
  const defaults: string[] = [];
  const answer = (field: 'languages' | 'display' | 'controls', line: string) => (suggested.has(field) ? defaults : lines).push(line);
  if (setup.title) lines.push(`- Title: ${setup.title}${setup.studio ? `, by ${setup.studio}` : ''}`);
  else if (setup.studio) lines.push(`- Developer: ${setup.studio}`);
  if (setup.genre) lines.push(`- Genre: ${setup.genre}`);
  if (setup.perspective) lines.push(`- Perspective: ${PERSPECTIVE_NAMES[setup.perspective]}`);
  else if (planning) lines.push('- View: not decided. Settle it in step 1.');
  for (const fact of architectureFacts(setup.architecture)) lines.push(`- ${fact}`);
  if (setup.modules?.length) lines.push(`- Requested gameplay helpers: ${setup.modules.join(', ')}`);
  if (setup.pitch) lines.push(`- Pitch: ${setup.pitch}`);
  if (setup.comparables?.length) lines.push(`- Similar games, as a reference for feel and scope and never to copy: ${setup.comparables.join(', ')}`);
  if (setup.players?.length) lines.push(`- Players: ${setup.players.map(id => PLAYER_NAMES[id]).join(', ')}`);
  if (setup.scope) lines.push(`- Size: ${SCOPE_NOTES[setup.scope]}`);
  const release = setup.release;
  if (release?.stores?.length) lines.push(`- Sells on: ${release.stores.map(id => STORE_NAMES[id]).join(', ')}`);
  if (release?.os?.length) lines.push(`- Desktop targets: ${release.os.map(id => OS_NAMES[id]).join(', ')}`);
  if (release?.steamAppId) lines.push(`- Steam App ID: ${release.steamAppId}`);
  if (release?.steamFeatures?.length) lines.push(`- Steam features planned: ${release.steamFeatures.map(id => STEAM_FEATURE_NAMES[id]).join(', ')}`);
  if (release?.milestone) lines.push(`- First milestone: ${MILESTONE_NOTES[release.milestone]}`);
  if (release?.playtime) lines.push(`- Expected playtime: ${PLAYTIME_NAMES[release.playtime]}`);
  if (release?.price) lines.push(`- Planned price: ${PRICE_NAMES[release.price]}`);
  if (release?.languages?.length) answer('languages', `- Languages at launch: ${release.languages.map(id => LANGUAGE_NAMES[id]).join(', ')}`);
  if (release?.steamLater && !release.stores?.includes('steam')) lines.push('- Steam: not now, but the user wants to release it on Steam one day');
  if (setup.platforms?.length) lines.push(`- Target platforms: ${setup.platforms.map(id => PLATFORM_NAMES[id]).join(', ')}`);
  if (setup.documents?.length) {
    const use = planning
      ? `. Read ${setup.documents.length > 1 ? 'the main one' : 'it'} to the end before you plan.`
      : '. The approved plan wins where they differ. Take details the plan leaves out from here.';
    lines.push(`- Design documents the user wrote (project-relative): ${setup.documents.join(', ')}${canRunTools ? use : ''}`);
  }
  const art = setup.art;
  if (art?.source) lines.push(`- Art that ships: ${ART_SOURCE_NAMES[art.source]}`);
  if (art?.styleId) lines.push(`- Art style: ${art.styleId} (see Project art style when present)`);
  if (art?.styleOptions?.length) lines.push(`- Looks to compare while planning: ${art.styleOptions.join(', ')}. None of them is the game's style until the user picks a sample.`);
  if (art?.direction) lines.push(`- Art direction: ${art.direction}`);
  if (art?.palette?.length) lines.push(`- Palette: ${art.palette.join(', ')}`);
  if (art?.pixelSize) lines.push(`- Pixel grid: ${art.pixelSize}px tiles/sprite unit`);
  if (art?.references?.length) {
    lines.push(`- Reference images (project-relative): ${listPictures(art.references)}${canRunTools ? '. Open them before creating art. A reference that shows a finished screen of this game is that screen\'s target: break it into layers before building the screen (`game-key-image`, screen breakdown).' : ''}`);
  }
  if (setup.display) {
    const { width, height, scaling } = setup.display;
    // A pixel game's size is how much world fits on screen. Read as the canvas size, it
    // shipped small canvases the browser blew up, text included (2026-11-11).
    const label = scaling === 'pixel-perfect'
      ? `Pixel resolution: ${width}x${height} world pixels on screen (${width >= height ? 'landscape' : 'portrait'}; not the canvas size)`
      : `Base resolution: ${width}x${height} (${width >= height ? 'landscape' : 'portrait'})`;
    answer('display', `- ${label}${scaling ? `, scaling: ${SCALING_NOTES[scaling]}` : ''}`);
  }
  if (setup.controls?.length) answer('controls', `- Controls: ${setup.controls.join(', ')}`);
  if (setup.notes) lines.push(`- Notes from the user: ${setup.notes}`);
  if (!lines.length && !defaults.length) return '';
  const intro = planning
    ? 'The user chose these during project setup, often quickly. While planning they are starting points to confirm with the user, not settled facts: say what you took from them and let the user confirm or correct it, as "New game plan" says. What the user confirms becomes a requirement. Once building, configure the project to match (window or viewport size, scaling and filtering, input mappings, target export) before building features. A palette listed here is one the user set, so keep new assets on it and on the pixel grid.'
    : `The user chose these during project setup. Treat them as requirements unless the user changes them in chat.${canRunTools ? ' When the project is not configured this way yet (window or viewport size, scaling and filtering, input mappings, target export), configure it before building features, and keep new assets on the stated palette and pixel grid.' : ''}`;
  return [
    GAME_SETUP_BLOCK_HEADING,
    '',
    intro,
    '',
    ...lines,
    ...(defaults.length ? ['', SUGGESTED_DEFAULTS_NOTE, ...defaults] : []),
    ...architectureGuidance(setup, planning, canRunTools, engine),
    ...renderReleaseRequirements(setup, canRunTools),
  ].join('\n');
}

/**
 * What the stated release asks of the build from the first scene. Retrofitting
 * any of this costs far more than starting with it, so it stands apart from the
 * Steamworks work itself, which waits until the plan calls for it.
 */
function renderReleaseRequirements(setup: GameProjectSetup, canRunTools: boolean): string[] {
  const release = setup.release;
  // Languages OpenPixo filled in are no reason to build translation.
  const languages = setup.suggested?.includes('languages') ? [] : release?.languages ?? [];
  const steam = release?.stores?.includes('steam') === true;
  const desktop = steam || release?.stores?.includes('itch') === true;
  const rules: string[] = [];
  if (setup.title) rules.push('Use the title above for the window title and the engine project name.');
  if (languages.length > 1) rules.push(`Put every player-facing string in a string table from the start, and use fonts that cover ${languages.map(id => LANGUAGE_NAMES[id]).join(', ')}.`);
  if (desktop) {
    rules.push('The deliverable is a desktop build. A web engine needs a desktop wrapper such as Electron; say so in the plan rather than treating a browser tab as the finished game. The wrapper goes in the game\'s own devDependencies at an exact version and the build loads it from the project, never OpenPixo\'s own copy or any other folder outside the project.');
    rules.push('Include a settings screen with fullscreen and windowed modes and volume, plus key rebinding when the game uses a keyboard, and a way to quit to the desktop.');
    rules.push('Keep saves and settings in the per-user data folder, never beside the game files.');
  }
  if (release?.steamLater && !steam) {
    rules.push('Steam later: keep the door open without doing the work now. Keep saves and settings in the per-user data folder, keep the build able to become a desktop build, and leave Steamworks (achievements, overlay, store art) until the user asks. Never invent an App ID.');
  }
  if (release?.os?.includes('steam-deck')) {
    rules.push('Steam Deck: the default controller setup must reach all content with no settings change, button prompts must show controller glyphs, the game must run at 1280x800 or 1280x720, and the smallest text must be at least 9 pixels tall at 1280x800 (12 is better).');
  }
  if (steam) {
    rules.push(`Steam: add Steamworks, store art, the demo and depots when the plan or the user calls for them, not before${canRunTools ? ', and use the steam-release skill when it is enabled' : ''}. Never invent an App ID.`);
    if (setup.art?.source !== 'own') {
      rules.push(`Steam asks developers to disclose generative AI content that ships with a game. Keep track of which shipped assets were generated${canRunTools ? ` (\`${PRODUCT_CLI_NAME} asset provenance <path> --json\`)` : ''} so the user can answer truthfully.`);
    }
  }
  return rules.length ? ['', 'From the first scene:', ...rules.map(rule => `- ${rule}`)] : [];
}

export const GAME_PLAN_BLOCK_HEADING = '## New game plan';
export const GAME_SHAPE_BLOCK_HEADING = '## A game is a game';
/** How an agent's shell reaches the host CLI; the same form the verification block teaches. */
const HOST_CLI = '"$PIXO_NODE_BIN" "$PIXO_BIN"';

/**
 * Base rules, so they sit near the top of the prompt. Antigravity compacts a long
 * conversation to a verbatim prefix of its first message, which drops the tool
 * environment, the skill index and the verification block at the end (2026-12-17
 * 毒茶 run, D7). The agent then ran a bare `pixo`, searched the disk for the CLI,
 * kept the checkout path it found and built the game with OpenPixo's own Electron.
 */
export const GAME_HOST_CLI_RULE = `OpenPixo's CLI: run it as \`${HOST_CLI} <command>\` (PowerShell: \`& $env:PIXO_NODE_BIN $env:PIXO_BIN <command>\`), also where a skill, a note or these instructions write \`${PRODUCT_CLI_NAME} <command>\`. \`${PRODUCT_CLI_NAME}\` is not on PATH. Never search the disk for the CLI or type out the paths these variables hold. Read a skill at the path Project skills gives (a staged copy in the project's \`.pixo-skills/\` folder); do not browse OpenPixo's own folders for skills or tools.`;
const GAME_PROJECT_BOUNDARY_RULE = 'Keep the game self-contained. Everything it needs to check, build, run or package lives in the project folder and is declared there: a tool such as a bundler or a desktop wrapper (for example `electron`) goes in the game\'s own dependencies at an exact version and is loaded from the project. Game code, scripts and configs use paths inside the project folder. Never point them outside the project folder, whether at OpenPixo\'s own files, its `node_modules`, the folder `$PIXO_BIN` is in or anywhere else on this computer: such a build works only here, and `game verify` fails it.';

function engineIsKnown(profile: EngineProfile | null | undefined): profile is EngineProfile {
  return Boolean(profile) && profile!.engine !== 'unknown' && profile!.confidence !== 'unknown';
}

type GameFacts = Pick<GameProjectPromptInput, 'gameSetup' | 'templateId' | 'engineProfile' | 'gamePlan'>;

/**
 * Whether the game is played in 3D: by the view the user chose, else by the starter the approved
 * plan names, else by the project's own. Flat characters in a 3D scene (`hd-2d`) are drawn like any 2D game's.
 */
export function gameIs3d(game: GameFacts): boolean {
  if (game.gameSetup?.perspective) return game.gameSetup.perspective.endsWith('-3d');
  const { starters: [planned], sure } = plannedStarters(game);
  if (planned && sure) return planned.templates.every(template => template.perspectives?.some(view => view.endsWith('-3d')));
  return game.templateId === 'godot4-3d' || game.engineProfile?.engine === 'threejs';
}

/** How plans written in chat name the view. 堕天's only said 固定斜俯视, and no view was ever chosen in a setup. */
const ISOMETRIC_IN_PLAN = /isometric|\b2\.5d\b|等角|等距|斜俯视|斜视角|斜\s*45/iu;

/** Whether the player walks through painted isometric places. A board keeps its own grid. */
export function gameIsIsometric(game: GameFacts): boolean {
  const { gameSetup: setup, gamePlan } = game;
  if (setup?.architecture?.world === 'board') return false;
  if (setup?.perspective) return setup.perspective === 'isometric-2d';
  return ISOMETRIC_IN_PLAN.test(gamePlan?.approvedPlan ?? '') && !gameIs3d(game);
}

/** How plans name it. */
const SIDE_VIEW_IN_PLAN = /\bside[- ]?(?:view|on|scroll\w*)|\bplatformer|横版|横向卷轴|侧视|侧面视角|平台跳跃|跑酷/iu;
/** Pixels cannot be bent along a slope. "像素" alone is mostly a unit, and "no pixel art" means a painted game. */
const PIXEL_ART = /(?<!\b(?:no|not|non|never|without)[- ](?:an? )?)pixel[- _]?art|(?<!(?:不|不是|不要|不用|不做|非|而非|别用))像素(?:风|画|艺术|美术|游戏)/iu;

/** Whether the player runs over painted ground that is seen from the side. */
export function gameIsSideView(game: GameFacts): boolean {
  const { gameSetup: setup, gamePlan } = game, plan = gamePlan?.approvedPlan ?? '', art = setup?.art;
  if (setup?.architecture?.world === 'board' || art?.pixelSize || setup?.display?.scaling === 'pixel-perfect' || PIXEL_ART.test(`${art?.styleId ?? ''} ${art?.direction ?? ''} ${plan}`)) return false;
  if (setup?.perspective) return setup.perspective === 'side-2d';
  return SIDE_VIEW_IN_PLAN.test(plan) && !gameIsIsometric(game) && !gameIs3d(game);
}

// 堕天, 2026-12-28: places came from code with random positions. Nothing was solid, and buildings stood in rows.
const ISOMETRIC_PLACES_BLOCK = `## Isometric places

Lay out every place the player walks in as one map file, by hand from its picture, and let \`${PRODUCT_CLI_NAME} game map <name>\` check and draw it before its art is made. Drawing, solid walls, ways, enemies and the small map all read that file. Read \`references/isometric-map.md\` of the \`game-art-set\` skill before the first place.`;

// Compared on 2026-12-30: paintings set side by side showed their cuts, tiles showed their repeat and had no slopes, and the hero floated in front of both.
const SIDE_VIEW_PLACES_BLOCK = `## Side-view places

Where the player walks, runs or jumps along ground, lay out every stretch as one map file and let \`${PRODUCT_CLI_NAME} game map <name>\` check its jumps and draw it before its art is made. With \`--ground\` it lays ground of any length from one painted sheet, with slopes, cliffs, ledges and what lies behind, and the game reads what is solid from the same file. Do this instead of loose ground tiles or paintings set side by side. Read \`references/side-view-map.md\` of the \`game-art-set\` skill before the first stretch.`;

/** Keep installed engines without any starters, but drop starters that the setup rules out. */
function compatibleEngineOptions(options: readonly GameEngineOption[], setup?: GameProjectSetup | null) {
  if (!setup) return options;
  return options.flatMap(option => {
    if (!option.templates.length) return [option];
    const templates = option.templates.filter(template =>
      gameTemplateMatchesGenre(template, setup.genre) &&
      gameTemplateMatchesSetup({ ...template, engine: option.engine }, setup));
    return templates.length ? [{ ...option, templates }] : [];
  });
}

/** The plain starters that can take the place of the project's own: `fits` says which are worth offering. */
function otherStarters(options: readonly GameEngineOption[], fits: (template: GameEngineOption['templates'][number], option: GameEngineOption) => boolean): GameEngineOption[] {
  return options.flatMap(option => {
    const templates = option.templates.filter(template => !template.genres?.length && fits(template, option));
    return templates.length ? [{ ...option, templates }] : [];
  });
}

/** The line on which a plan gives its engine: "Engine: Three.js (`threejs-vite`)", "4. **引擎：** …". */
const PLAN_ENGINE_LINE = /^[\s>#*-]*(?:\d+[.、)][\s*]*)?(?:game\s+)?(?:engine|(?:游戏)?引擎)[^\n:：]{0,12}[:：](.*\p{L}.*)$/gimu;
/** What a plan says of its engine; empty when it has no line for it. */
export const planEngineLines = (plan: string) => [...plan.matchAll(PLAN_ENGINE_LINE)].map(line => line[1]).join('\n');

interface PlannedStarters {
  starters: GameEngineOption[];
  /** The plan leaves the project's own starter out. A text with both ("from A to B", "A, not B") is for the agent to read. */
  sure: boolean;
}

/** The starters the approved plan names beside the project's own; none when that one is there for this plan. */
function plannedStarters({ gamePlan, gameSetup, engineProfile, templateId }: GameFacts): PlannedStarters {
  const none = { starters: [], sure: false };
  if (gamePlan?.status !== 'approved' || !templateId || !engineIsKnown(engineProfile)) return none;
  const { engine } = engineProfile;
  const plan = gamePlan.planNow ?? gamePlan.approvedPlan ?? '';
  const lines = planEngineLines(plan);
  if (gamePlan.settledEngine === lines) return none;
  const text = (lines || plan).toLowerCase();
  const names = (name: string) => text.includes(name.toLowerCase());
  const own = names(GAME_ENGINE_NAMES[engine] ?? engine) || names(templateId);
  const all = gamePlan.engineOptions ?? [];
  const madeWith = all.find(option => option.templates.some(({ id }) => id === templateId))?.engine;
  const starters = compatibleEngineOptions(all, gameSetup).flatMap(option => {
    // Its files are of that engine already: an earlier turn switched by hand, and there is nothing to swap.
    if (option.engine === engine && madeWith !== engine) return [];
    const named = option.templates.filter(({ id }) => id !== templateId && names(id));
    // Without an engine line the plan has to leave the project's engine out: it may only mention the other one.
    const templates = named.length || option.engine === engine || !names(option.name) || (own && !lines) ? named : option.templates;
    return templates.length ? [{ ...option, templates }] : [];
  });
  // "Three.js. Godot is not installed here": the one it names first is the one it asks for.
  const mentioned = ({ name, templates }: GameEngineOption) => Math.min(...[name, ...templates.map(({ id }) => id)].map(item => text.indexOf(item.toLowerCase())).filter(at => at >= 0));
  starters.sort((a, b) => mentioned(a) - mentioned(b));
  // The name of the engine alone does not mean the project's own starter when the other one is of that engine too.
  return { starters, sure: !(starters.some(option => option.engine === engine) ? names(templateId) : own) };
}

const NO_MATCHING_STARTER = 'No compatible starter matches this setup. Explain the mismatch and ask the user how to proceed. Never silently change the camera, systems or engine.';

/**
 * Unity has no OpenPixo starter: the agent makes the project with the Unity CLI.
 * The CLI will not create a project in a folder that exists, so the project goes
 * in a new subfolder, which engine detection finds. Editor logs that the CLI
 * writes carry the Unity account's access token, so the agent stays out of them.
 */
const UNITY_NEW_PROJECT = [
  'Unity has no OpenPixo starter. When the approved engine is Unity, make the project with the Unity CLI from this folder:',
  '- Run `unity --version`. It must print a Unity CLI version (1.x). If `unity` is missing or is not the Unity CLI, ask the user to install the Unity CLI (`winget install Unity.CLI` on Windows, or the latest Unity Hub) and a Unity 6 Editor, then stop.',
  '- Run `unity projects create <Name> --path . --no-cloud --with-pipeline --template <template> --non-interactive --json`. It makes the Unity project in a new `<Name>` folder here, so the files already in this folder stay. Pick a short ASCII `<Name>` from the game\'s title. Use `com.unity.template.universal-2d` for a 2D game and `com.unity.template.urp-blank` for 3D. `unity templates list --installed --json` lists the templates on this machine.',
  '- Exit code 198 or a license error means the user has to sign in to Unity Hub and activate a license (`unity license status` shows its state). Tell them, delete the half-made `<Name>` folder, and try again only after they say it is done.',
  `- Then run \`${HOST_CLI} game verify --steps check --json\`; the host finds the Unity project in its folder. Follow the \`unity-csharp\` skill for the first scene, the build entry and what the user tries in the Editor.`,
  '- Do not open or print the Editor logs the Unity CLI writes, and do not use `unity run`, `unity build` or `unity test`. They hand the Unity account\'s access token to the Editor, which writes it into those logs. Check and build with `game verify`.',
];

function renderEngineOption(option: GameEngineOption, canRunTools: boolean): string {
  const templates = option.templates.map(template => {
    const kit = template.genres?.length ? [
      `a kit for ${template.genres.map(genre => genre.replaceAll('-', ' ')).join(' or ')} games`,
      ...(template.perspectives ?? []).map(view => PERSPECTIVE_NAMES[view]),
      ...architectureFacts(template.architecture),
    ].join(', ') : '';
    if (canRunTools) return `\`${template.id}\` (${template.name}${kit ? `, ${kit}` : ''})`;
    return kit ? `${template.name} (${kit})` : template.name;
  }).join(', ');
  const state = option.available
    ? 'ready on this machine'
    : `not found on this machine${option.missingTools.length ? ` (missing ${option.missingTools.join(', ')})` : ''}, so the user would have to install it first`;
  return `   - ${option.name}${templates ? `: ${templates}` : ': no OpenPixo starter'}; ${state}.`;
}

/**
 * The planning steps, in order, with their labels in both UI languages. The
 * fifth is the build itself, so a planning reply can say where the user is in
 * the whole journey ("第 2 步 / 共 5 步：画风").
 */
export const GAME_PLAN_STEPS = [
  { en: 'Gameplay', 'zh-CN': '玩法' },
  { en: 'Art', 'zh-CN': '画风' },
  { en: 'Engine and tech', 'zh-CN': '引擎与技术' },
  { en: 'Plan', 'zh-CN': '计划' },
  { en: 'Build', 'zh-CN': '制作' },
] as const;

/** Style samples shown in one round of the art step; the user may ask for as many rounds as they like. */
const STYLE_SAMPLES_PER_ROUND = 3;
/** Where the samples go, so the chosen one stays in the project as the style reference. */
const STYLE_SAMPLE_FOLDER = 'concept';

export const GAME_EXPERIENCE_BLOCK_HEADING = '## Who you are helping';

const EXPERIENCE_RULES: Record<GameExperience, string[]> = {
  first: [
    'The user is making a game for the first time. Write for a beginner:',
    '- Use plain words. When a game or technical term is needed, explain it in a few words the first time (for example "hitbox: the area that counts as touching").',
    '- Offer concrete choices with a short example each, rather than open questions.',
    '- Take small steps and say what each one is for.',
    '- Do not bring up engines, frameworks, file formats or code unless the user asks or a choice needs it, and then in plain words: describe what the game will do, not how it is built.',
  ],
  some: ['The user has made a game or two before. Use common game terms, explain anything specialised in a few words, and keep choices concrete.'],
  experienced: ['The user is an experienced game developer. Use standard terms without explaining them, keep summaries short, and ask about technical choices directly when they matter.'],
};

/** App config `gameExperience`, asked on the first new game. Absent until the user answered. */
export function renderGameExperienceBlock(experience: GameExperience | null | undefined): string {
  const rules = experience ? EXPERIENCE_RULES[experience] : undefined;
  return rules ? [GAME_EXPERIENCE_BLOCK_HEADING, '', ...rules].join('\n') : '';
}

function stepLabelExample(index: number): string {
  const step = GAME_PLAN_STEPS[index]!;
  const total = GAME_PLAN_STEPS.length;
  return `"第 ${index + 1} 步 / 共 ${total} 步：${step['zh-CN']}" / "Step ${index + 1} of ${total}: ${step.en}"`;
}

/** How far into a reply its step label may sit: after a heading mark or a short greeting, not deep in the text. */
const STEP_LABEL_SEARCH_CHARS = 200;
const STEP_LABEL_PATTERNS = [
  new RegExp(`第\\s*([1-9])\\s*步\\s*[/／]\\s*共\\s*${GAME_PLAN_STEPS.length}\\s*步`, 'u'),
  new RegExp(`\\bStep\\s+([1-9])\\s+of\\s+${GAME_PLAN_STEPS.length}\\b`, 'iu'),
];

/**
 * The planning step a reply says it is on, read from the label every planning reply
 * opens with ({@link stepLabelExample}); null when its opening has no such label.
 */
export function gamePlanStepOfReply(reply: string | null | undefined): number | null {
  if (typeof reply !== 'string') return null;
  const opening = reply.slice(0, STEP_LABEL_SEARCH_CHARS);
  for (const pattern of STEP_LABEL_PATTERNS) {
    const step = Number(pattern.exec(opening)?.[1]);
    if (step >= 1 && step <= GAME_PLAN_STEPS.length) return step;
  }
  return null;
}

const STAGE_LABEL_EXAMPLE = '"阶段 1 / 共 4：能玩的最小版本" / "Stage 1 of 4: the smallest playable version"';

/**
 * Owner decision (2026-11-10). Before approval: the five-step conversation every
 * new project has, each step confirmed by the user. After approval: build one
 * stage per turn and wait for the user between stages, plus the starter to begin
 * from while no engine exists yet. An imported game has no plan state and gets neither.
 */
export function renderGamePlanBlock(
  plan: GamePlanPromptInput | null | undefined,
  engineProfile: EngineProfile | null | undefined,
  canRunTools = true,
  setup?: GameProjectSetup | null | undefined,
  experience?: GameExperience | null | undefined,
  planTool = true,
  { templateId, planArt, lean = false }: Pick<GameProjectPromptInput, 'templateId' | 'planArt' | 'lean'> = {},
): string {
  if (!plan) return '';
  const engineChosen = engineIsKnown(engineProfile);
  const options = compatibleEngineOptions(plan.engineOptions ?? [], setup);
  const quick = setup?.scope === 'quick';
  const threeDimensional = gameIs3d({ gameSetup: setup, templateId, engineProfile, gamePlan: plan });
  if (plan.status === 'approved') {
    const { starters, sure } = engineChosen ? plannedStarters({ gamePlan: plan, gameSetup: setup, engineProfile, templateId }) : { starters: options, sure: true };
    const now = engineChosen && !sure ? `${GAME_ENGINE_NAMES[engineProfile.engine] ?? engineProfile.engine} game now (starter \`${templateId}\`)` : null;
    return renderApprovedPlanBlock(plan, engineChosen, starters, now, canRunTools, quick, engineChosen ? gameEngineHasPlaytest(engineProfile.engine) : null, !threeDimensional,
      !threeDimensional && (!engineChosen || engineProfile.engine === 'phaser'), lean);
  }

  const engineName = engineChosen ? GAME_ENGINE_NAMES[engineProfile.engine] ?? engineProfile.engine : '';
  const missingTools = engineChosen ? missingEngineTools(engineProfile) : [];
  const readyElsewhere = options.filter(option => option.available && option.engine !== engineProfile?.engine).map(option => option.name);
  // Looks the user picked to compare come first, with the notes the samples need.
  const compared = (setup?.art?.styleOptions ?? []).map(id => plan.artStyles?.find(style => style.id === id) ?? { id, title: id });
  const styleLine = (style: GamePlanArtStyle) => `   - ${canRunTools ? `\`${style.id}\`: ` : ''}${style.title}${style.prompt ? `. Style notes: ${style.prompt}` : ''}${style.negativePrompt ? ` Avoids: ${style.negativePrompt}` : ''}`;
  const others = (plan.artStyles ?? []).filter(style => !compared.some(item => item.id === style.id)).map(styleLine);
  const styles = compared.length ? [] : others;
  const looks = compared.length ? [
    `   The user picked ${compared.length} looks to compare in Game setup. ${canRunTools && planTool ? 'In the first round make exactly one sample in each and name its look beside the picture' : 'Describe each of them for this game'}. Do not swap one for a look of your own unless they ask:`,
    ...compared.map(styleLine),
    ...(others.length ? ['   Other installed styles, only for a later round if none of those fits:', ...others] : []),
  ] : [];
  const stepNames = GAME_PLAN_STEPS.map((step, index) => `${index + 1}. ${step['zh-CN']} ${step.en}`).join(', ');
  // A runtime that cannot load the host planning tool makes no image before approval.
  const deferSamples = canRunTools && !planTool;
  const sampleCount = compared.length ? String(compared.length) : quick ? '2' : `2 or ${STYLE_SAMPLES_PER_ROUND}`;

  const intro = [
    GAME_PLAN_BLOCK_HEADING,
    '',
    'This game has no approved plan. Every new OpenPixo project is planned in chat first, in the steps below, and work starts only after the user approves the plan. A first prompt that says "build it", however detailed, does not end planning; only the user\'s approval does, and you cannot approve for them: they do it in the host.',
    '',
    deferSamples
      ? 'The host holds the same line: until approval this run cannot change the project or make images. Do not write code, scaffold, install dependencies or create project files. The media rule about making art applies only after approval, and so do the style samples.'
      : `The host holds the same line: until approval this run cannot change the project${canRunTools ? ', asset recipes are refused and only images can be made' : ''}. Do not write code, scaffold, install dependencies or create project files. The media rule about making art applies only after approval; before it, make only the style samples step 2 describes.`,
    '',
    'Do not ask where the game will be sold, which systems it targets or what it costs: it is not part of planning.',
    '',
    `The journey has five steps: ${stepNames}. Work through them in order, so the user takes part in every decision and the game ends up as they imagine it:`,
    `- Start every planning reply with the step label in the user's language, for example ${stepLabelExample(1)}.`,
    '- A step may take several turns. In each turn, open with a line on what you took from the user\'s messages and Game setup, ask only this step\'s open questions in one short <question-form> (at most 3 questions; concrete options a beginner can pick from, each with a short example, the recommended one listed first and marked "(recommended)"), then end the turn and wait.',
    '- End every step by asking the user to confirm it, and go on to the next step only once they have. Two steps never share a form.',
    '- Do not put the steps or the build stages in your to-do or plan tool: they are the plan you are writing, not work this turn does, and the host would show them to the user as unfinished tasks.',
    '- Never skip a step because Game setup answers it. Setup answers (genre, title, pitch, style) are starting points to confirm, not settled facts. Do not re-ask what the user already said in this conversation. Summarize answers they already supplied for this step and offer quick confirmation.',
    '- The first message after Game setup is wording the app wrote for the user. When it calls the setup answers decided, confirm them briefly instead of asking them again; when it names a shorter route (one form, a plan of a few lines), still follow these steps.',
    ...(canRunTools ? [renderDesignDocumentPlanningRule(planTool)] : []),
    ...(quick ? [`- This is a quick game (Size in Game setup): something playable, and shareable as a link, after 2 to 4 hours of work. Keep every step short, usually one turn and one small form each, with ${sampleCount} style samples and 3 stages, but still confirm each step with the user.`] : []),
    '',
    '1. **Gameplay** (玩法), as many turns as it takes. Cover what the player does second to second, the goal or signs of progress, any win or loss conditions, the controls, what makes it fun or different, and how big the first version is. Settle the view too (flat or 3D; from the side, above, behind the player or through their eyes): the user\'s own words about it, such as "a 3D racer seen from behind", win over the starter the project was made with. Ask with concrete examples to pick from (for a platformer: "stomp enemies to beat them" or "dodge enemies and collect stars"), not abstract questions. When the user leaves gameplay open, propose a ' + (lean ? '' : 'small, ') + 'recognizable interaction grounded in their idea. Use genre conventions to suggest options. Include only features that serve the agreed experience. When the genre is its scale (a football match, a city, a real-time battle) and the size the user chose cannot hold it, say in one line what the first version is instead (这一版是射门挑战，不是完整比赛) and offer the full-scale version as the other option. When it is clear, write a short "one minute of play" (玩一分钟是这样的): why the player acts, what they see and do, and what visibly changes in their first minute, in plain words. Ask the user to confirm it or correct it, and revise until they confirm. A number or size the user gave (ten rooms, eight islanders) is the finished game: plan for it, reach it through the stages, and never recommend less. When it is too much for one game, say so in one sentence and let them decide. When they gave none and pick a bigger first version than the one you recommended (more content, more systems), tell them plainly what that means: ' +
      `${planArt?.credits === false ? 'more stages and more time' : 'more stages, more time and more credits'} before they can play it, and more that can go wrong. ${lean ? 'Say it once and plan for the size they want.' : 'Then recommend starting with the small version and adding the rest as later stages. Say it once; if they still want the bigger version, plan for it.'}`,
    ...(lean ? [LEAN_PLAN_SIZE] : []),
    '   Settle three more things in this step, a line each, and propose an answer when the user has none. How long it lasts: when the user names a length or you propose one, say where the minutes come from, in numbers (eight favours of about four minutes and the ways between them; eight nights of four hands), for someone who reads, thinks and looks around. What the idea asks of the player: the rule this game is about (a lamp that burns down, a hook that swings over gaps) and what goes wrong for a player who ignores it. Why play again: what is different next time (the deal, the map, the choices on offer) or what carries over (an unlock, a record). Offers drawn each round come from a pool clearly larger than what is shown at once. When a round lasts more than about three minutes, say what new thing arrives when, up to its last minute (an enemy, a tool, a place, a rule), and when money or points carry over, what they still buy after the first win. In a game of levels or rooms, say what each asks of the player that the one before did not. A story told once needs no reason to play again.',
    ...(canRunTools ? ['   When `game-flow-review` is listed in Project skills, read it before settling the first minute and use it to decide what the style samples need to show. Keep this within the current planning steps.'] : []),
    ...(canRunTools ? [`   Before your first gameplay form, when the \`game-design-doc\` skill is listed, read \`references/design-lenses.md\`${planTool ? '' : ' if its text is available in this turn (skip missing references)'}, and offer the optional twists it describes as options in that form, with keeping the game as it is among them. The step label still appears once, at the very start of your reply: a line you write before reading the file is that start, so do not repeat the label after it.`] : []),
  ];

  const palette = 'A palette is a requirement only when the user set it (Palette in Game setup, or in chat); never impose a style\'s own palette.';
  const art = deferSamples
    ? [
        `2. **Art** (画风): this planning run has no image tool, so no style sample can be made before the plan is approved. Say so plainly in this step, in one sentence a beginner understands: right after they approve the plan, stage 1 begins by making ${sampleCount} style samples of the game in the look they pick here, and they choose one before any other art or screen is made.`,
        `   Then describe ${compared.length ? 'the' : '2 or 3'} candidate looks for the confirmed game in words, using concrete differences in rendering, lighting and composition, and let the user pick one or describe their own. When Game setup lists reference images, look at them first and say what each look takes from them.`,
        ...looks,
        ...(styles.length ? ['   Candidate styles: pick from these installed styles, or propose your own from the gameplay and any reference the user gave:', ...styles] : []),
        `   The pick goes into the written plan; this run cannot record a style or a style reference. ${palette}`,
      ]
    : canRunTools
    ? [
        `2. **Art** (画风): show the user what the confirmed game could look like. Make ${sampleCount} small style samples of this game. Each sample is a key image: a screenshot of the confirmed game in play, drawn in one candidate look. Keep the same player decision, information and available actions across looks. Follow the \`game-key-image\` skill to pin down the look the user means, write the shared brief and test each result before you show it, then ask the user to pick one or describe changes. Make a new round whenever they ask for one (at most ${STYLE_SAMPLES_PER_ROUND} images a round).`,
        ...looks,
        ...(compared.length ? [] : styles.length ? ['   Candidate styles: pick from these installed styles, or propose your own from the gameplay and any reference the user gave:', ...styles] : ['   Propose candidate styles from the gameplay and any reference the user gave.']),
        `   Make each sample with one \`pixo_plan\` call to \`plan\` using \`action: "concept"\`, a listed \`model\`, the full \`prompt\`, a new \`path\` under \`${STYLE_SAMPLE_FOLDER}/style-<n>.png\`, the display’s aspect (e.g. \`aspect: "16:9"\`) and \`styleId: "none"\`. The sample’s Style DNA carries its look. To edit a picture, pass its project-relative path as \`image\`. Show each finished sample by its path.`,
        '   The media section says which image models can make them, how they are paid and what to do when there is none.',
        `   The picked image is the game's style reference. Name its path and check \`styleGet\`. Unless \`autoReference\` is true, record the pick as advisory with \`styleReference\` and the chosen \`path\`. Only the user can enable, replace, disable or clear an automatic reference. Save a picked installed style with \`styleSet\` and its \`id\`. ${palette}`,
      ]
    : [
        `2. **Art** (画风): describe ${compared.length ? 'the' : '2 or 3'} candidate styles for the confirmed game in words, using concrete differences in rendering, lighting and composition, and let the user pick one or describe their own. A palette is a requirement only when the user set it.`,
        ...looks,
        ...(styles.length ? ['   Installed styles the user can choose from:', ...styles] : []),
      ];

  art.splice(1, 0, GAME_PICTURE_IS_THE_LOOK);

  const beginner = experience === 'first' ? ' Say it in a sentence a beginner understands, with no engine jargon.' : '';
  const canUsePhaser = options.some(option => option.engine === 'phaser' && option.available);
  const godot = options.find(option => option.engine === 'godot');
  const engineHint = quick && canUsePhaser
    ? ` For a quick game, preselect Phaser when it fits the confirmed view and systems. It runs here and is easy to share as a link.${godot ? ` Godot is fine when the user asks for it${godot.available ? '' : ', needs installing first'} and exports desktop games.` : ''}`
    : '';
  // What the user can switch to: the starter in the folder is only a first guess at the engine.
  const ownViews = options.flatMap(option => option.templates).find(template => template.id === templateId)?.perspectives;
  const starters = missingTools.length ? otherStarters(options, (_template, option) => option.available && option.engine !== engineProfile?.engine)
    : ownViews && !setup?.perspective ? otherStarters(options, template => Boolean(template.perspectives?.some(view => !ownViews.includes(view)))) : [];
  const example = starters.find(option => option.available) ?? starters[0];
  const switchTo = example ? [
    ...starters.map(option => renderEngineOption(option, canRunTools)),
    `   When they take one, the plan names it on a line of its own, "Engine: ${example.name}${canRunTools ? ` (\`${example.templates[0]!.id}\`)` : ''}". It replaces the project's starter after approval.`,
  ] : [];
  const engine = !engineChosen
    ? [
        `3. **Engine and tech** (引擎与技术): ask which engine to build in.${options.some(option => option.available) ? ' Recommend one that is ready on this machine and fits the confirmed game. Say why in a line.' : ''}${engineHint}${beginner}`,
        ...(options.length
          ? ['   Offer only these:', ...options.map(option => renderEngineOption(option, canRunTools))]
          : [plan.engineOptions?.length ? NO_MATCHING_STARTER : '   - Ask what the user has installed; the host could not list engines in this run.']),
        '   If the user picks one that is not on this machine, say plainly that it has to be installed before anything can be built or run here, and ask them to install it or pick one that is ready. Do not plan around an engine that cannot run here without saying so.',
      ]
    : missingTools.length
      ? [`3. **Engine and tech** (引擎与技术): already chosen: ${engineName}, so do not ask which engine again. But ${missingTools.map(id => `\`${id}\``).join(', ')} is not found on this computer, so nothing built in it can be run or checked here. In this step, say so plainly and ask whether the user will install it (then ${hasPathSetting(missingTools) ? 'set its path in Settings → Game engines if it is not found' : `restart ${PRODUCT_NAME}, which finds it only after a restart`}) or switch to an engine that runs here${readyElsewhere.length ? ` (${readyElsewhere.join(', ')})` : ''}. If they keep ${engineName}, the written plan starts with installing it.${switchTo.length ? ' Otherwise offer only:' : ''}`, ...switchTo]
      : [`3. **Engine and tech** (引擎与技术): the engine is already chosen: ${engineName}, and it is ready here. Do not ask which engine again: confirm it in one sentence and one yes/no question, together with anything Game setup leaves open about the build (resolution, scaling, controls).${beginner}`,
        ...(switchTo.length ? ['   When this starter does not fit the view confirmed in step 1 or what the user asked for, do not ask them to confirm it: say so in a sentence and recommend the one below that does.', ...switchTo] : [])];

  // Undefined means the models are not known, so the plan says when an estimate is due.
  const artEstimate = planArt?.credits === false ? `These pictures cost no ${PRODUCT_NAME} credits: say nothing about credits or an art budget.` : `When the art would be paid with ${PRODUCT_NAME} credits, add an estimate of how many images that is and what it costs, at about ${ART_BUDGET_ESTIMATE_CREDITS.image} credits a new image and ${ART_BUDGET_ESTIMATE_CREDITS.edit} an image made from references. The user sets or adjusts the art budget anytime on the art budget line above the message box, or approves each batch on an art card when you generate it; approving the game plan itself does not spend credits and you cannot set the budget.`;
  const approveAsk = `Then ask the user to press "${GAME_PLAN_APPROVE_LABELS.en}" ("${GAME_PLAN_APPROVE_LABELS['zh-CN']}") above the message box, or to reply with changes. That button is there only while your latest reply is the complete plan, so answer anything they say at this step, be it a question or a yes in chat, in a line or two under the step label, then give the complete plan again, unchanged unless they asked for a change. Do not ask for approval with a form.`;
  const artList = threeDimensional ? 'List the art to be made in all.'
    : `List the art to be made in all, naming the animations of each character that moves (${planArt?.picturePerDirection
      ? 'its design, and for each state the sheets that hold the directions it faces: eight when it moves freely seen from above, one in a side view. A sheet is one image of up to 16 frames, so four directions of four frames are one image, and a character that looks the same from both sides needs five directions, the other three mirrored'
      : 'its states, one image each, plus its design'}).${starters.some(option => option.templates.some(template => template.perspectives?.some(view => view.endsWith('-3d')))) ? ' In 3D they are models or shapes moved in code and need none of these pictures.' : ''}`;
  const stages = quick ? '3' : '3 to 6';
  const writtenPlan = [
    `4. **Plan** (计划): only once steps 1 to 3 are confirmed. Short, in the user's language and plain words: the game in a sentence, the confirmed one minute of play, ${deferSamples ? 'the look the user picked' : `the style reference image${canRunTools ? ' by its path' : ''}`} and art direction, and the engine on a line of its own ("Engine: <name>" or "引擎：<名字>") that names no other engine. Then ${stages} build stages (阶段), numbered: stage 1 is ${lean ? 'a first playable version of the core loop in a real place of the game' : 'the smallest playable version of the core loop'}, and each stage says what the user will be able to try at its end, which screens it adds and which art it needs. When a length was agreed, each stage says how much of that length it adds, so that the last one reaches it. When a stage needs pictures, end its text with their number on a line of its own, "Pictures: 8" or "图片：8", so a later change that needs more can be seen.${deferSamples ? ` Stage 1 opens with the style samples: its text says first that it makes ${sampleCount} samples in the picked look for the user to choose from (先出 ${quick ? 2 : 3} 张画风样图供你挑选，再……), and you count them in the art.` : ''} ${canRunTools ? 'Every screen the style reference does not show (a character, bag, shop or upgrade screen, a map, a menu hub) gets its own layout image before it is built; count those images in the art.' + (threeDimensional ? '' : ` ${lean ? LEAN_PLAN_ART : GAME_PICTURE_PLAN_ART}`) : 'Every screen the style reference does not show gets a short written layout (what the player needs to see first, where the controls and supporting information sit) before it is built.'} ${artList} ${artEstimate} ${approveAsk}`,
    ...(lean ? [LEAN_PLAN_WHOLE_GAME] : []),
    `The approved gameplay concept is the first checkpoint. When there is a chosen image, put its exact project-relative path (a sample under concept/, or the user's own reference image when that is the chosen look) on a separate plain line in the written plan using "Gameplay target: <path>" or "画面目标：<path>". Include only the selected image on this line. Omit that line when samples were skipped. Never invent a path for skipped samples. For each screen say what it shows and what the player can do there.${experience === 'experienced' ? '' : ' Leave pixel sizes, other file and folder names and version numbers to the build.'} Count illustrated frames, controls, bars and the main subject in the art.`,
    `Match every picture to a screen. ${canRunTools ? 'Look at each picture the user gave, those saved from a document too, and say which screen it shows.' : 'Say which screen each picture the user gave shows.'} In the stage that builds a screen with a picture of its own${canRunTools ? ', given or to be made as its layout image' : ''}, put a plain line for it: "Screen target: <screen> = <path>" or "界面目标：<界面> = <路径>", such as "Screen target: World map = concept/screen-map.png". One screen a line. The game is compared with these pictures screen by screen, so a picture without a line is not checked. A picture that shows no screen, such as a cast sheet, gets no line: name it with the art.`,
    'You build this game, not a studio. When the user asks how long it takes, give your own time: a stage is one sitting, from under an hour to a few hours, longer with more pictures, plus the time the user takes to answer. Once a stage is built, go by how long that one took. Never answer with the weeks or months people would need.',
    'Under one short heading (成品包含 / The finished game), the plan also names the parts every finished game has: a title screen, the controls shown on screen when they are first needed, a pause with music and effects volume, every ending with a way back to a new game, and what is saved. Put each in a stage, the last one unless play needs it sooner, and count its art. Keep them light in a short game: one title picture, and one panel that serves pause and endings. When this game has no use for one, or the user does not want it, say so in the plan.',
    ...(threeDimensional ? ['This game is 3D, so say how its characters and props are made: ready models, generated models, or shapes built in code with painted surfaces. Shapes built in code look simpler than the sample, so tell the user. Count only pictures the player will see, such as wall and floor textures, flat props, interface art and the title. A sheet of poses drawn as a guide is not game art.'] : []),
    `Aim for well under ${groupedCount(GAME_PLAN_TARGET_CHARS)} characters: the user reads the whole plan before approving. A step 4 reply over ${groupedCount(GAME_PLAN_RECORD_MAX_CHARS)} characters cannot be approved. ` +
    `Approval requires a complete step 4 reply. Begin with "Step 4 of 5: Plan" or "第 4 步 / 共 5 步：计划". Open each stage with a plain line of its own, "Stage 1: <short name>" or "阶段 1：<短名字>", numbered consecutively. The name is repeated at the top of every build reply, so keep it to a few words. Write the rest of the stage below that line: what to try, its screens, its art and its "Pictures:" or "图片：" line. Start whatever follows the last stage, such as the art list, with a heading ("## Art", "## 美术"), or it counts as part of that stage. When the user asks for another number of stages, plan exactly that many, up to ${GAME_STAGE_MAX}. End with the exact line "Ready for approval." or "等待批准。" only when the full proposal is ready for review.`,
    ...(lean ? [] : ['Keep stage 1 to one playable screen. First assemble the background and actors at play size. Next skin the HUD and one representative action. Then make that interaction playable. Show it and compare it to the approved concept before expanding. Defer rewards, map and other systems to later stages.']),
    '5. **Build** (制作) starts after approval, one stage at a time; this section says how once the plan is approved.',
  ];

  return [
    ...intro,
    ...art,
    ...engine,
    ...writtenPlan,
    '',
    'Before step 4, when the user only wants a question answered, answer it. A question alone is never a plan proposal.',
  ].join('\n');
}

/** After approval: one stage per turn, each tried and confirmed by the user before the next. */
function renderApprovedPlanBlock(
  plan: GamePlanPromptInput,
  engineChosen: boolean,
  options: ReadonlyArray<GameEngineOption>,
  /** What the project is, when the plan names its starter as well as those in `options`. */
  projectNow: string | null,
  canRunTools: boolean,
  quick: boolean,
  /** Null while the game has no engine yet: the first building turn picks one, and it may have no playtest. */
  hasPlaytest: boolean | null,
  /** Whether it is drawn flat, so that a screen can be built from the parts of its picture. */
  flat: boolean,
  /** Whether `game picture` can cut its screens: drawn flat, and in Phaser or not in an engine yet. */
  cuts: boolean,
  lean: boolean,
): string {
  const recorded = plan.approvedPlan?.trim();
  const passedReplay = `a passing input replay in this turn${lean ? '' : ' and all required comparisons'}`;
  const usersTry = 'the user\'s own try is the check, so say so and tell them exactly what to try';
  const label = `- Start every build reply with the stage label${plan.planFile ? '' : ' in the user\'s language'}, for example ${STAGE_LABEL_EXAMPLE}. ${plan.planFile
      ? 'The "Game plan" note of the turn gives the stage and its label: use that label word for word, in the language it is written in. When the note gives no label, write none. The `Built:` lines in the plan say what the earlier stages really hold: start from those, the project notes and the files.'
      : 'Take the current stage from your last stage label in this conversation. A conversation the user opened for the next stage starts with their message naming it: build that stage, treat the earlier ones as built and confirmed, and read the project notes and files for what they hold. Otherwise the first build turn is stage 1.'} If the plan has no stages, open the first build turn by listing ${quick ? '3' : '3 to 6'} in a few lines (stage 1 is the smallest playable version of the core loop), then build stage 1.`;
  const samples = `- If the plan defers the style samples to stage 1 (its planning run could not make images) and \`${HOST_CLI} style get "$PIXO_PROJECT_ID" --json\` shows no style reference, open stage 1 with them, before any code: make them in the look the user picked as the \`game-key-image\` skill says, under \`${STYLE_SAMPLE_FOLDER}/style-<n>.png\`, show each by its path, and end the turn with a <question-form> asking the user to pick one or describe changes. The rule on listing art first applies to them. Once the user picks, record it with \`${HOST_CLI} style reference "$PIXO_PROJECT_ID" <path>\` and build the rest of stage 1 to match it. ${GAME_PICTURE_STYLE_REFERENCE}`;
  const todo = '- Your to-do or plan tool holds only this stage\'s own steps, never the later stages: the host shows anything left open there as unfinished work and offers to continue it, and the next stage waits for the user.';
  const form = '- End the turn with a <question-form>: go on to the next stage (name it), or what to change first. Never start the next stage until the user says so. Apply the changes they ask for before moving on, and ask again. Give the option that goes on the value "next-stage". The app then opens a new conversation for that stage, which gets the plan and the project notes and nothing that was said here, so write what the next stage has to know into the project notes first.';
  // 长夜 and 龙骨城, 2026-12-28: the plan's approval was taken for this OK, and drawing 18 of 293 pictures was reported as a saving.
  const art = '- Before generating any art, list what you will make (what, how many, the animation states of each character that moves, and about how many credits when it is paid from the art budget) and wait for the user\'s OK. Approving the plan is not that OK. Its number of pictures is an estimate from before the work began, and no budget to save on: make everything the plan promises, every direction, state, place and item. One sheet can hold several, so compare the things and not the count. To make less, ask with this list, not in the report afterwards. One OK is enough for everything on the stage\'s list. When it is paid from the art budget and the project asks before spending, that list is the art card ("Asking before spending" in the media section); when the turn note says the project spends without asking, list it and go ahead. Keep new art matching the style reference the plan names.';
  const finishing = '- In the last stage, build the finishing parts the plan lists. When the plan names none, say which of these the game still lacks (title screen, controls on screen, pause with volume, endings, saving) and ask in this stage\'s form whether to add them.';
  const readme = '- In the last stage, also rewrite `README.md` for this game (its name, what it is, the controls, how to start it), keeping only the starter notes that still apply.';
  const untested = '- Before you call the last stage complete, trace the whole game in the code: from the title to an ending and into a second game, and whether a player who ignores the rule the game is about would lose or do clearly worse. Count how many minutes it holds and say that beside the length the plan names. When runs are meant to differ, check that every start takes a new random seed. Say that it has not been played.';
  const length = '- Measure how long it lasts: put the minutes of the player who knows the way, and what you expect of a person who reads, thinks and looks around, beside the length the plan or the user named. Do this already in the stage that lays out the whole world or all the rounds, while there is time to add to it. Under half of the promised length, the game is not finished: add places, rounds or steps that ask something new, or show the user both numbers and ask. Never stretch it with waiting, slower movement or tougher enemies alone, and keep the opening easy: someone on their first try gets past it and sees something new before losing. Give both numbers in your reply, also when they fit.';
  const seed = '- When runs are meant to differ, every game a player starts takes a new random seed, also the first one after opening the page. Only a value in the address, such as `?seed=7`, repeats one, for your checks. Start it twice from the title and compare what was dealt or laid out.';
  const change = `- ${plan.planFile ? 'Change the plan only as described above.' : 'Change the plan only when the user asks.'} Do not run the planning conversation again.`;
  const after = '- After the last stage, say what the finished game has and ask what the user wants next.';
  const evidence = `- Only after ${hasPlaytest === false ? `building and running it as far as this engine allows here (it has no \`${HOST_CLI} game playtest\`: ${usersTry})`
      : hasPlaytest || !canRunTools ? passedReplay
        : `${passedReplay} (an engine without \`${HOST_CLI} game playtest\`, such as Unity: only after building and running it as far as it allows here; ${usersTry})`}${plan.planFile ? `, and with the stage\'s \`Built:\` line in \`${GAME_PLAN_FILE}\`` : ''}, write the exact line "Stage complete." or "阶段完成。" immediately before the final question form. ${plan.planFile ? '' : 'Keep the stage count from the approved plan. '}With missing or failed evidence, explain what remains and stay on this stage.${plan.planFile ? ' When the Game plan note says only the \`Built:\` line is missing, write it and the completion line without playing again.' : ''}`;
  const lines = [
    GAME_PLAN_BLOCK_HEADING,
    '',
    plan.planFile ? 'The user approved this game\'s plan:'
      : recorded
      ? 'The user approved this game\'s plan. The host recorded it when they approved; changes the user asked for in chat since then win over it:'
      : 'The user approved this game\'s plan in this conversation: it is your last message before their approval.',
    ...(recorded ? ['', '<approved-plan>', recorded, '</approved-plan>'] : []),
    ...(plan.planFile ? ['', ...renderGamePlanFileRules()] : []),
    '',
    `Build it in stages (阶段), one stage per turn${quick ? ', keeping each one short' : ''}:`,
    ...(lean ? renderLeanBuildRules({ cli: HOST_CLI, canRunTools, cuts, planFile: Boolean(plan.planFile),
      shared: { label, samples, todo, art, evidence, form, finishing, readme, length, seed, untested, change, after } }) : [
    label,
    '- When the project has a README.md at its root, read it before your first change. Reuse the systems that fit the approved plan. The confirmed camera and gameplay take priority over kit defaults.',
    ...(canRunTools ? [samples] : []),
    '- Start with one playable screen even if a large first stage lists later screens. Treat those as the next checkpoints, preserving the approved scope. Break the first screen into three small tasks and preview each result separately. First place the setting, player and one opponent when applicable. Next finish the illustrated HUD and one action, such as a single card. Then make the interaction playable. Expose the playable preview immediately. Defer menus, rewards, map and the remaining systems until the user has seen this screen and given visual sign-off.',
    ...(canRunTools ? [
      ...renderGamePictureBuildRules(HOST_CLI, flat),
    ] : []),
    '- Before writing your first scene, controller, enemy, UI, level or reward moment in a stage, read the matching skill in "Project skills" (the engine skill plus the gameplay, art or UI skills this stage touches, usually 1 or 2). Rely on it for how the engine behaves and which traps to avoid. Its numbers, colours, layouts and sample code are examples: choose this game\'s own from the approved plan, the style reference and what the player should feel at that moment, then tune them in play.',
    ...(canRunTools ? [`- Before you write a screen the style reference does not show (a character, bag, shop or upgrade screen, a map, a menu hub), make its layout image from the style reference with this stage's art (the \`game-key-image\` skill, step 6), drawn as a real screenshot of the agreed state. Use familiar game layouts where they fit, such as floating panels over the dimmed game scene. Build the screen to match it, check it beside it with \`${HOST_CLI} game verify --screenshot --compare <image>\`, and name each screen's image in the project notes.`,
      '- Compare every screen of the stage that has a "Screen target" line this way, not only the first. Bring the screen up in the state its picture shows, with the same level, progress and locks (`--query`, `--wait-for`). Give the game an address option for that when a new save cannot show it. The comparison fails on pictures drawn larger than they are, stretched frames, text too small for a phone, fonts that did not load, a background in focus where the picture is not, and pieces of another size or colour. Then open the close-ups image it names and compare the material pair by pair: border thickness, corner ornaments, lettering, button depth, what is painted behind. A piece that is plainer than in the picture is not done, however well the layout fits. On a screen that was not cut from its picture, redraw a piece at the size it is shown, or build a frame from nine slices, instead of scaling it up.'] : []),
    todo,
    `- Build only the current stage. Then ${canRunTools ? 'run it and playtest its loop with real input as Verification defines it, and say what you tried and what happened' : 'check it as well as you can and say it has not been playtested'}, and tell the user in plain words what is done, what you know still falls short, and exactly how to try it: what to open or press, and which keys or clicks do what.`,
    ...(canRunTools ? ['- Read the plan\'s one minute of play beside your frames: whatever it says the player sees, as far as this stage goes, has to show on screen and not only in the rules (a gecko that turns the colour of the wall has that colour).'] : []),
    evidence,
    form,
    art,
    finishing,
    ...(canRunTools ? [readme] : []),
    canRunTools
      ? '- Before you call the last stage complete, play the whole game the way a new player would, in as many replays as it takes: from the title to an ending and into a second game, with a pause and a volume change on the way, once with the mouse alone and once with the keys alone when it takes both. This last check is worth several minutes: the 60 to 90 seconds in Verification are for one changed screen. Then play one whole round at its planned length as three different players: one who only confirms menus, one who makes sensible moves but ignores the rule the game is about (never uses the hook, plants the same crop every time), and one who uses it. A web or Godot game plays them in seconds with \`game playtest --fast --player\`, to the end of the round: these three results and the minutes you report come from the game itself, never from a simulation you wrote. When runs differ, play the one who uses the rule on three of them, and when that player keeps losing, the game is too hard or the player too simple: find out which. For other engines use a rules-only simulation where the rules allow it, otherwise one replay each. The first two have to lose or do clearly worse, and something new has to arrive until close to the end. When that is not so, the levels or numbers are not finished: change them, or tell the user. In a story or a game nobody can lose, check instead that different choices lead somewhere different.'
      : untested,
    ...(canRunTools ? [
      length,
      seed,
      '- Then look at the finished game in play, as a stranger would. Slips against a layout image are fixed before this and do not count. Answer each of these in your reply, in one line: what moves while the player does nothing; how long one round makes the player only watch, and whether that can be skipped or shortened; what a late minute or level asks that the first did not; which big moment is small or silent. Fix the two weakest answers in this stage and tell the user which they were.'] : []),
    change,
    after,
    ]),
  ];
  if (canRunTools && options.some(option => option.templates.length > 0)) {
    const swap = 'the command below replaces a starter nobody has changed, and keeps the plan, `concept/`, `references/` and your notes. When it answers that the project already holds files, delete nothing: go on with them if a stage was already built there, otherwise ask the user whether you may replace them yourself.';
    lines.push('', `${engineChosen
      ? projectNow
        ? `This project is a ${projectNow}, and the approved plan also names ${options.length === 1 && options[0]!.templates.length === 1 ? 'the starter' : 'the starters'} below. Read which one it asks for. When it keeps the project's own, skip this. When it asks for the other, swap it before anything else: ${swap}`
        : `This project was made with another starter than the approved plan names. Before anything else, swap it: ${swap} When the plan only mentions that engine and keeps the project's own, skip this.`
      : 'This project has no engine yet.'} Begin from the starter for the chosen engine, not hand-rolled files: \`${HOST_CLI} game scaffold --template <id> --json\` copies it into this folder and records the engine for verification. When a starter is a kit for the approved game's genre, begin from it only if the camera and systems also fit the approved plan. Otherwise use a compatible plain starter. Then install its dependencies with \`${HOST_CLI} game install-deps --json\`. When the approved engine is not on this machine, do not scaffold or build around it: tell the user plainly and ask them to install it or switch engine first. Starters:`, ...options.map(option => renderEngineOption(option, true).trimStart()));
  } else if (!engineChosen && !options.length && plan.engineOptions?.length) {
    lines.push('', NO_MATCHING_STARTER);
  }
  if (!engineChosen && canRunTools && options.some(option => option.engine === 'unity')) lines.push('', ...UNITY_NEW_PROJECT);
  return lines.join('\n');
}

/**
 * The per-turn reminder for a new game. Static per plan status, but sent every turn
 * with the host protocol markers, because a resumed session is not sent the stable
 * prompt again and these are the rules the user notices when they slip. Empty for a
 * project with no plan state. `besidePlanNote`: the "Game plan" note
 * (`renderGamePlanProgressNote`) goes out with this turn too. It alone knows the stage,
 * whether the reply takes a label and how the engine is checked, so this leaves that out.
 */
export function renderGamePlanTurnNote(status: GamePlanPromptInput['status'] | null | undefined, locale?: string | undefined, besidePlanNote?: { builds: boolean } | null): string {
  if (!status) return '';
  const normalized = normalizePromptLocale(locale);
  const language = normalized
    ? `in ${promptLanguageName(normalized)} unless the user writes in another language`
    : 'in the user\'s language';
  if (status === 'planning') return `New game, planning: start your reply with the label of the step you are on (for example ${stepLabelExample(1)}), stay on that one step until the user confirms it, and write everything the user reads ${language}.`;
  // A summary, or a second chat beside the one that builds: the plan's note gives it no work either.
  if (besidePlanNote && !besidePlanNote.builds) return `Write everything the user reads ${language}.`;
  return besidePlanNote
    ? `New game, building: build at most one stage in this turn, check it and say what happened, tell the user how to try it, end with a <question-form> asking what to do next or what to change first, and write everything the user reads ${language}.`
    : `New game, building: start your reply with the label of the stage you are on (for example ${STAGE_LABEL_EXAMPLE}), build only that stage, playtest its loop with real input as Verification defines it and say what happened, tell the user how to try it, end with a <question-form> asking to go on or change something first, and write everything the user reads ${language}.`;
}

/**
 * Per-turn note while building, when the approved first screen's comparison no longer
 * counts. The next stage cannot open in a new conversation until it is captured again,
 * and neither the agent nor the user used to hear why (合兵守堤 run, 2026-12-21).
 */
export function renderFirstScreenProofTurnNote(target: string, review: Pick<GameFirstScreenReview, 'status' | 'screen' | 'changed' | 'issues'>): string {
  if (review.status !== 'stale') return '';
  const what = { inventory: 'its entry in src/visuals.json', target: 'the target picture', images: 'its pieces\' images' };
  const changed = review.changed?.length ? review.changed.map(part => what[part]).join(', ') : 'its inventory, target or images';
  return `First-screen proof is stale: the comparison of the first screen${review.screen ? ` (${review.screen})` : ''} with ${target} was taken before ${changed} changed`
    + (review.issues?.length ? `, and the screen now reports: ${review.issues.join('; ')}` : '')
    + `. Before this stage is complete, capture it again with \`${HOST_CLI} game verify --steps run --screenshot --compare ${target} --json\` and replay one input on that screen. `
    + 'If the game opens on an intro or another screen first, add `--wait-for <openpixoState field>=<value>` (or `--delay <seconds>`) so the capture lands on the first screen. Tell the user when you do.';
}

/** What a game is in this product; a website is what the owner rejected. */
export const GAME_SCREEN_AND_TEXT_HEADING = 'Screen and text:';

/**
 * Pixel games came out blurry with unreadable text (owner report, 2026-11-11). Agents
 * set Phaser's `pixelArt: true` on the whole game, which turns antialiasing off and
 * makes the browser scale the entire canvas, text included, with hard pixel edges, so
 * letters broke apart in the preview pane and at Windows display scaling; and they used
 * 12-13 px text on a 1280x720 canvas.
 */
const GAME_SCREEN_AND_TEXT_RULES = [
  GAME_SCREEN_AND_TEXT_HEADING,
  '- The game renders at the size it is shown, so pictures and text stay sharp in any window: a canvas of 1280x720 or more with Phaser `Scale.FIT`, or `Scale.RESIZE` with a layout that follows the window; in Godot, stretch mode `canvas_items`. Never draw a small canvas and let the browser blow it up.',
  '- Pixel art gets its chunky look by zooming the world, not by shrinking the canvas: the world camera zooms by a whole number so the pixel resolution in Game setup fits the window (Phaser `cameras.main.setZoom(n)` with `roundPixels: true`; Godot `Camera2D.zoom`, not scale mode `integer`, which cuts the game off on a laptop and leaves wide borders on a large screen). Sprites and tiles get nearest-neighbor filtering one by one (Phaser `texture.setFilter(Phaser.Textures.FilterMode.NEAREST)`; Godot default texture filter Nearest and 2D snap to pixel). Do not set Phaser `pixelArt: true` or `antialias: false` on the whole game: they scale the whole canvas, text included, with hard edges.',
  '- Text, HUD and menus are drawn at screen scale, outside the world zoom (Phaser: a UI scene or camera at zoom 1; Godot: Control nodes in a CanvasLayer, with Linear filtering if text looks jagged). As the player sees it in a 1280x720 window, text is at least 16 px tall, body text 20 px or more, Chinese, Japanese and Korean text 18 px or more, with an outline or a panel behind it on a busy background. A pixel font is drawn at a whole multiple of its own size and never smoothed.',
  '- In the playtest screenshot every string must be readable without zooming in. If one is not, fix it before moving on.',
].join('\n');

export function renderGameShapeBlock(canRunTools = true): string {
  return [
    GAME_SHAPE_BLOCK_HEADING,
    '',
    '- Before laying out a screen, identify the player’s goal, the information and its source, available actions and where the result appears. Use sample values in concepts and live state for changing labels, balances and controls in the game. Include only screens and controls the flow needs.',
    'Build a game, not a webpage about a game. A browser-engine game (Phaser, Three.js, plain canvas) is the whole window: one full-viewport canvas with nothing around it, scaled by the engine. Draw any title screen, level select, HUD, pause, settings, how-to-play and credits as in-game scenes in that canvas.',
    '',
    '- The HTML page holds only the canvas mount: no margin, no scrollbars, no other content.',
    '- No landing page, hero section, marketing copy, feature or stat cards, page header, footer or navigation, and no game in a box on a page. This holds even when the game is small or the request sounds like a demo, unless the user explicitly asks for a website.',
    '- Inside the canvas a screen is a game screen, not a page: menus sit over the game\'s own scene (panels over the dimmed game are fine), never on a flat empty backdrop; no unstyled text buttons, no previous and next paging, unless the user asks for it or the game\'s genre draws its menus that way.',
    `- Use the chosen engine${canRunTools ? ' and its starter' : ''} rather than a hand-rolled canvas loop, unless the user chose plain canvas.`,
    '- Frontend, landing-page and web-design skills, including global ones installed outside this project, are for websites. Do not load or follow them for a game: its look comes from the plan and the project art style.',
    '- Desktop engines (Godot, Unity and others) follow their own scene and UI conventions.',
    '',
    GAME_SCREEN_AND_TEXT_RULES,
  ].join('\n');
}

export const GAME_IMAGE_LOOK_BLOCK_HEADING = '## Looking at images';

/**
 * For a run whose runtime is told it reads text only: every picture stays out of the
 * conversation, and a separate image model answers one question about one image. The
 * other blocks keep their "if you can view images" wording; this block says a look is
 * how this run views them.
 */
export function renderImageLookBlock(): string {
  return `${GAME_IMAGE_LOOK_BLOCK_HEADING}

You cannot open images directly in this run: a picture you read is not shown to you. Look at any image through the host instead, one question at a time:

\`\`\`bash
"$PIXO_NODE_BIN" "$PIXO_BIN" look <path> --question "<specific question>"
\`\`\`

PowerShell: \`& $env:PIXO_NODE_BIN $env:PIXO_BIN look <path> --question "..."\`. For a long question use \`--prompt-file <path|->\` instead of \`--question\`.

- Use it for every image you need to judge: verification screenshots (\`screenshots[].path\`), the playtest overview (\`playtest.overview.path\`) and frames, generated art and recipe candidates, style samples, and the user's reference images. The path is a project file or a path the host returned. It prints a text answer; only that text joins this conversation.
- Ask one specific question per look, naming what to check, never "describe this". For example: "Is the player sprite standing on the floor tiles, and is any HUD text cut off at the right edge?" or "How many coins are visible, and is the score number readable?"
- A look costs a fraction of a credit. When an answer leaves a detail open, look again with a narrower question, or at a single frame, rather than guessing.
- Look to decide something you need: whether the change shows and nothing broke, or which candidate to keep. Do not look again to find more things to improve.
- Wherever these instructions say "if you can view images", or tell you to open, view or inspect an image, \`look\` is how you do it, and it counts: you can view images. Opening each image only once does not apply to looks.
- Report what the look answered, not what you expected to see. If a look fails, say the image was not inspected.`;
}

export const GAME_CLOUD_TOOLS_BLOCK_HEADING = '## Cloud tools';

/**
 * The cloud tools a hosted run may call, one line each. Each call answers in a few lines, so a
 * tool costs this conversation far less than a skill file would. `look` has its own block.
 */
export function renderCloudToolsBlock(tools: readonly CloudToolInfo[] | undefined): string {
  const listed = [...(tools ?? [])].filter((tool) => tool.id !== 'look').sort((a, b) => a.id.localeCompare(b.id));
  if (!listed.length) return '';
  return [
    GAME_CLOUD_TOOLS_BLOCK_HEADING,
    '',
    `Ask a cloud tool one specific question when its description fits the task: \`"$PIXO_NODE_BIN" "$PIXO_BIN" tool <id> --question "<question>"\`, adding \`--file <image>\` for an image tool or \`--text-file <path>\` for a text tool. It prints a short answer on this task's credits. Pass only what it needs to judge.`,
    '',
    ...listed.map((tool) => `- \`${tool.id}\` (${tool.input}): ${tool.description}`),
  ].join('\n');
}

/** Planning on a runtime without the host tool: its models and payment rules wait for stage 1. */
const PLANNING_WITHOUT_TOOL_MEDIA_BLOCK = `${GAME_MEDIA_CONTRACT_HEADING}\n\nThis planning run has no image tool from the host. Make no images and call no media tool, provider API or script before the plan is approved: stage 1 makes the style samples.`;

/**
 * All projects use their engine and files. A new project plans in chat first.
 * Block order is fixed: base rules, engine profile, project art style, game setup, the user's
 * experience, game plan,
 * game shape, game asset generation, recipes, verification and runtime context. While planning the
 * recipe and verification blocks are absent, since the host refuses that work.
 */
export function composeOpenPixoGamePrompt(input: GameProjectPromptInput): string {
  const planning = input.gamePlan?.status === 'planning';
  const reviewOnly = input.sessionMode === 'plan' && !planning;
  // A text-only provider cannot look anything up, so it keeps the full rules.
  const lean = input.lean === true && input.streamFormat !== 'plain';
  const parts = lean ? renderLeanBaseRules({ planning, reviewOnly, baseDir: input.baseDir, language: renderLanguageRule(input.locale), hostCli: GAME_HOST_CLI_RULE }) : renderGameBaseRules(input);
  const canBuild = input.streamFormat !== 'plain' && !planning && !reviewOnly;
  parts.push(QUESTION_FORM_CONTRACT);
  // Project extension skills can be appended by the host after composition.
  if (canBuild) parts.push(lean ? LEAN_SKILL_WRITE_BOUNDARY : SKILL_WRITE_BOUNDARY);
  // A text-only provider has no shell, so dispatcher and verify commands would
  // only contradict the limitation stated in the base rules.
  const canRunTools = input.streamFormat !== 'plain';
  const planTool = input.planTool !== false;
  if (canRunTools && !canBuild) parts.push(planTool
    ? 'Open skill files only with the `pixo_plan` tool’s `read` action, by the paths in Project skills. Do not search hidden folders or use shell commands for them.'
    : 'Use only skill text provided in this turn. Skip unavailable references and do not search hidden folders or use shell commands to read them.');
  // A new project has no engine to inspect; the plan block asks for one instead.
  // Nobody has to install what only the starter the approved plan replaces would need.
  const engineProfile = input.engineProfile && plannedStarters(input).starters.length
    ? { ...input.engineProfile, tools: input.engineProfile.tools?.filter(tool => tool.resolved) } : input.engineProfile;
  if (!planning || engineIsKnown(engineProfile)) parts.push(renderEngineProfileBlock(engineProfile, canBuild));
  const artStyleBlock = renderGameArtStyleBlock(input.artStyle, canBuild);
  if (artStyleBlock) parts.push(artStyleBlock);
  const setupBlock = renderGameSetupBlock(input.gameSetup, canRunTools && !reviewOnly, planning, input.engineProfile?.engine);
  if (setupBlock) parts.push(setupBlock);
  const experienceBlock = renderGameExperienceBlock(input.gameExperience);
  if (experienceBlock) parts.push(experienceBlock);
  // A read-only review of an existing project must not start the next approved stage.
  const approved = input.gamePlan?.approvedPlan?.trim();
  const planBlock = reviewOnly
    ? (approved ? `## Approved plan for reference\n\n${input.gamePlan?.planFile ? `This is the file \`${GAME_PLAN_FILE}\` as it was at the start of this conversation. The "Game plan" note sent with each turn says how far it is and what changed since, and wins over this copy.\n\n<approved-plan>\n${approved}\n</approved-plan>${planTool ? `\n\nWhen you change the plan:\n${renderGamePlanEditRules(false).join('\n')}` : ''}` : approved}` : '')
    : renderGamePlanBlock(input.gamePlan, input.engineProfile, canRunTools, input.gameSetup, input.gameExperience, planTool, { ...input, lean });
  if (reviewOnly && canRunTools) parts.push(`${planTool ? 'Inspect project files with the `pixo_plan` tool’s `list` and `read` actions when available.' : 'Inspect project files with your own read-only file tools.'} Do not run commands, write files, generate assets or start a build.${input.gamePlan?.planFile && planTool ? ' A change to the plan that the user asks for is the one exception: the "Game plan" note of the turn says how to make it.' : ''}`);
  if (planBlock) parts.push(planBlock);
  parts.push([lean ? renderLeanShapeBlock(GAME_SHAPE_BLOCK_HEADING, !reviewOnly) : renderGameShapeBlock(canRunTools && !reviewOnly),
    ...(canBuild ? [renderGameFontRule(HOST_CLI)] : [])].join('\n'));
  if (canRunTools && !reviewOnly && input.imageLook && !(planning && !planTool)) parts.push(planning
    ? 'To inspect a sample, use the `pixo_plan` action `look` with a project-relative `path` and a specific `question`. It uses task credits. If it fails, say you could not inspect the image.'
    : renderImageLookBlock());
  const cloudToolsBlock = canBuild ? renderCloudToolsBlock(input.cloudTools) : '';
  if (cloudToolsBlock) parts.push(cloudToolsBlock);
  if (canRunTools && !reviewOnly) parts.push(planning && !planTool
    ? PLANNING_WITHOUT_TOOL_MEDIA_BLOCK
    : input.mediaContractBlock?.trim() ?? renderGameMediaGenerationContract({ engineProfile: input.engineProfile, planning, threeDimensional: gameIs3d(input), lean }));
  const recipesBlock = canBuild ? renderGameRecipesBlock(input.recipes, GAME_RECIPES_PROMPT_LIMIT, lean) : '';
  if (recipesBlock) parts.push(recipesBlock);
  const charactersBlock = canBuild ? renderGameCharactersBlock(input.characters) : '';
  if (charactersBlock) parts.push(charactersBlock);
  const motionBlock = canBuild ? renderGameMotionBlock(input.motion) : '';
  if (motionBlock) parts.push(motionBlock);
  if (canBuild && gameIsIsometric(input)) parts.push(ISOMETRIC_PLACES_BLOCK);
  if (canBuild && gameIsSideView(input)) parts.push(SIDE_VIEW_PLACES_BLOCK);
  if (canBuild) {
    parts.push(lean ? renderLeanVerificationBlock({ heading: GAME_VERIFICATION_BLOCK_HEADING, commands: GAME_VERIFY_COMMANDS,
      plainCommandRule: GAME_VERIFY_PLAIN_COMMAND_RULE, evidenceRule: GAME_VERIFY_EVIDENCE_RULE }) : renderGameVerificationBlock());
    parts.push(...[renderGameWaitingBlock(input.waitNote), renderGameWorkersBlock(input.workers, gameIsIsometric(input))].filter(Boolean));
  }
  const blocks: Array<[string, string | null | undefined]> = [
    ['Runtime planning tool', canRunTools ? input.planToolNote : null],
    ['User instructions', input.userInstructions],
    ['Project instructions', input.projectInstructions],
    [`Active skill${input.skillName ? `: ${input.skillName}` : ''}`, input.skillBody],
    ['Active plugin', input.pluginBlock],
  ];
  for (const [title, body] of blocks) {
    if (body?.trim()) parts.push(`## ${title}\n\n${body}`);
  }
  for (const block of input.activeStageBlocks ?? []) {
    if (block.trim()) parts.push(block);
  }
  return parts.join('\n\n');
}

/**
 * agy truncates a rule file past 24,000 bytes, on line boundaries. The standing
 * rules stay under this cap so the daemon's frontmatter still fits.
 */
export const OPENPIXO_STANDING_RULES_MAX_BYTES = 20_000;

export interface OpenPixoStandingRulesInput extends GameProjectPromptInput {
  /** Absolute path of the file that holds this conversation's complete instructions. */
  instructionsPath: string;
  /** The `## Project skills` index exactly as the complete instructions carry it. */
  skillIndex?: string | undefined;
}

/**
 * What a run must not lose when its runtime compacts the conversation.
 *
 * Antigravity sends OpenPixo's instructions as the first user message, and its
 * compaction replaces the history with a summary that keeps only a prefix of
 * each earlier request: about 10k characters of a 98k prompt (毒茶 run, agy
 * 1.5.32; reproduced on 1.6.1). The CLI form, the skill index and the verify
 * block came later and were lost, so the agent searched the disk for the CLI and
 * built the game against OpenPixo's checkout. Workspace rules sit in agy's
 * system instruction, which a compaction leaves unchanged, so the daemon writes
 * this text as a rule beside a file holding the complete instructions
 * (docs/agent-adapters.md, "Instructions that survive compaction").
 *
 * Built from the same input and rules as `composeOpenPixoGamePrompt`, so it
 * never says more than the turn allows: read-only turns get no CLI or build
 * rules. The skill index goes last, cut on whole lines to fit.
 */
export function composeOpenPixoStandingRules(input: OpenPixoStandingRulesInput): string {
  if (input.streamFormat === 'plain') return '';
  const planning = input.gamePlan?.status === 'planning';
  const reviewOnly = input.sessionMode === 'plan' && !planning;
  const canBuild = !planning && !reviewOnly;
  const sections = planning
    ? `"${GAME_PLAN_BLOCK_HEADING}"`
    : canBuild
    ? `"${GAME_VERIFICATION_BLOCK_HEADING}" or "${GAME_MEDIA_CONTRACT_HEADING}"`
    : `"${GAME_ENGINE_BLOCK_HEADING}"`;
  const parts = [
    '# OpenPixo standing instructions',
    `OpenPixo, the game workbench the user works in, sent its complete instructions as the first message of this conversation. When the conversation is compacted, only the start of that message is kept; these rules stay. The complete instructions are saved in ${JSON.stringify(input.instructionsPath)}. Once a summary of earlier conversation has replaced the history, read from that file the sections the current work needs before you go on (for example ${sections}): they still apply. Leave that file and its folder unchanged.`,
    `The selected project folder is ${input.baseDir ? JSON.stringify(input.baseDir) : 'the runtime working directory'}. Work directly in it.`,
    renderLanguageRule(input.locale),
    planning
      ? `This run is read-only: the host keeps the project unchanged until the user approves the plan. Plan the game with the user as "${GAME_PLAN_BLOCK_HEADING}" in the complete instructions describes.`
      : reviewOnly
      ? 'This conversation is in Plan mode, and the host keeps this run read-only. Inspect and propose; wait for the user to request execution before editing files.'
      : '',
    'Ask the user with an inline <question-form> whose body is JSON, as "## Essential questions" in the complete instructions describes. The host returns the answers as the next user message.',
  ];
  if (canBuild) {
    if (input.gamePlan?.planFile) parts.push(`The approved plan is the file \`${GAME_PLAN_FILE}\` in the project folder. The "Game plan" note sent with each turn says which stage you are on. The rules for keeping the file true are under "${GAME_PLAN_BLOCK_HEADING}" in the complete instructions.`);
    parts.push(
      GAME_HOST_CLI_RULE,
      GAME_PROJECT_BOUNDARY_RULE,
      [
        'After changing code, scenes or assets, check the game through the host:',
        '',
        '```bash',
        ...GAME_VERIFY_COMMANDS.slice(0, 3),
        '```',
        '',
        GAME_VERIFY_PLAIN_COMMAND_RULE,
        '',
        `${GAME_VERIFY_EVIDENCE_RULE} A build stage ends with a playtest that drives its core loop with real input; a passing screenshot alone does not make it playable.`,
      ].join('\n'),
      renderGameWaitingBlock(input.waitNote),
      input.workers ? `How to hand art and checking to a worker is under "${GAME_WORKERS_BLOCK_HEADING}" in the complete instructions.` : '',
    );
  }
  const rules = parts.filter(Boolean).join('\n\n');
  const index = input.skillIndex?.trim();
  if (!index) return rules;
  return `${rules}\n\n${fitSkillIndex(index, OPENPIXO_STANDING_RULES_MAX_BYTES - utf8Bytes(rules) - 2)}`;
}

/** Whole lines of the index, from the top, then a note that more are in the complete instructions. */
function fitSkillIndex(index: string, budget: number): string {
  if (utf8Bytes(index) <= budget) return index;
  const note = '- More skills than fit here are listed in the complete instructions file, under the same heading.';
  const kept: string[] = [];
  let used = utf8Bytes(note);
  for (const line of index.split('\n')) {
    const cost = utf8Bytes(line) + 1;
    if (used + cost > budget) break;
    kept.push(line);
    used += cost;
  }
  return [...kept, note].join('\n');
}
