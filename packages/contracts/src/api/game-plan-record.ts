// What the app knows about an approved plan beside its text (`game-plan-file.ts`): how far
// each stage has come, every change since the approval with the message that asked for it,
// and which changes still wait for the user's yes. The daemon keeps this outside the
// project folder. No file and no agent can write it.
import type {
  GamePlanChangeText,
  GamePlanDifference,
  GamePlanDocument,
  GamePlanFileProblem,
  GamePlanLocale,
  GameScreenTarget,
} from './game-plan-file.js';
import type { GameEngineId } from './game-project.js';

/**
 * - `doing`: a turn began on it.
 * - `ready`: the turn that finished it wrote down how it came out (`gameStageIsNoted`), and its play test ran
 *   without errors. In an engine without a play test the user's own try is the check.
 * - `done`: the user went on to the next stage, or marked it finished.
 */
export type GameStageState = 'todo' | 'doing' | 'ready' | 'done';

/** Why a stage its agent called complete is not ready. */
export type GameStageMissing = 'built-note' | 'playtest' | 'comparison';

/**
 * - `waiting`: needs the user's yes, and is not built until then.
 * - `applied`: in the plan, not built yet.
 * - `built`: in the game.
 * - `taken-back`: the user or the agent withdrew it.
 * - `undone`: its turn was undone, so what it asked for is not done.
 */
export type GamePlanChangeState = 'waiting' | 'applied' | 'built' | 'taken-back' | 'undone';

/** The user's message a change came from. The daemon attaches it, never the agent. */
export interface GamePlanChangeRequest {
  messageId: string | null;
  conversationId: string | null;
  /** The start of the message, kept because the message itself can be deleted. */
  text: string;
}

export interface GamePlanChange extends GamePlanDifference {
  id: string;
  state: GamePlanChangeState;
  at: number;
  runId: string | null;
  /** Null when the user accepted an edit made to the file outside a turn. */
  request: GamePlanChangeRequest | null;
}

export interface GamePlanChangeView extends GamePlanChange {
  canTakeBack: boolean;
  /**
   * What the next turn that builds still has to do about it. `build`: agreed for a part of the game
   * that is already begun, and no turn has worked on it since. `remove`: out of the plan again,
   * after a turn had worked on it.
   */
  work?: 'build' | 'remove';
}

/**
 * How a screen stands beside its picture, from its last `game verify --screenshot --compare`.
 * - `none`: not compared yet.
 * - `no-picture`: the picture is not in the project yet, or not any more.
 * - `compared`: nothing was measured as wrong. Whether it looks right is for the user to say.
 * - `faults`: something was, such as an enlarged picture or text too small to read.
 */
export type GameScreenCheck = 'none' | 'no-picture' | 'compared' | 'faults';

export interface GameScreenView extends GameScreenTarget {
  check: GameScreenCheck;
  /** How many things were measured as wrong. */
  faults: number;
  /** What the agent wrote that it still lacks beside its picture. Empty: nothing. Left out while it has not said. */
  lacks?: string;
  /** The game changed since that was written, and nobody has put the screen beside its picture again: it may be there by now. */
  lacksOld?: true;
  /** Where that is something: its place among the stage's gaps as the agent ordered them, the biggest first. */
  gap?: number;
  /** The URL parameters with which the agent opened the web game right at this screen. The user can start there too. */
  opensAt?: string;
}

/** Where the agent opened a web game by URL parameters while it tested it (`pixo game playtest --query at=finale`). */
export interface GameOpening {
  opensAt: string;
  /** The first picture of it: a ref of `GET /api/projects/:id/game/verify/:ref`. */
  image?: string;
  /** The pictures of the plan it was put beside there. */
  targets: string[];
}

/** A moment of the game the user can start from. */
export interface GameStartPoint { name: string; opensAt: string; image?: string }

/** "at=big-fight&seed=7" reads "Big fight", and "level=4&rope" reads "Level 4 · Rope". The agent's own word, for want of a screen's name. */
export function gameOpeningName(query: string): string {
  const words = [...new URLSearchParams(query)].filter(([key]) => key !== 'seed').map(([key, value]) => !value ? key : /^(?:at|screen|scene|open|start|view|state|moment)$/i.test(key) && !/^\d+$/.test(value) ? value : `${key} ${value}`);
  return words.map(word => word.replace(/[-_]+/g, ' ').trim()).filter(Boolean).map(word => word[0]!.toUpperCase() + word.slice(1)).join(' · ').slice(0, 60);
}

/** The moments somebody can start from: the plan's screens in its order, then whatever else the agent opened, the newest first. */
export function gameStartPoints(view: Pick<GamePlanView, 'stages' | 'openings'> | null | undefined): GameStartPoint[] {
  const openings = view?.openings ?? [], seen = new Set<string>();
  return [...(view?.stages ?? []).flatMap(stage => stage.screens), ...openings.map(({ opensAt }) => ({ name: gameOpeningName(opensAt), opensAt }))].flatMap(({ name, opensAt }) => {
    if (opensAt === undefined || !name || seen.has(opensAt)) return [];
    seen.add(opensAt);
    const image = openings.find(opening => opening.opensAt === opensAt)?.image;
    return [{ name, opensAt, ...(image ? { image } : {}) }];
  });
}

export interface GameStageView {
  id: string;
  /** Its place among the approved stages; null while the stage waits for a yes. */
  number: number | null;
  title: string;
  /** The approved text. A waiting change to it is only in `changes`. */
  text: string;
  pictures: number | null;
  /** The screens it adds that have a picture to match. */
  screens: GameScreenView[];
  built: string | null;
  state: GameStageState;
  missing: GameStageMissing[];
  /** It was called complete, and then a turn that was stopped changed the game: this stage, or the next one already. */
  stopped?: true;
  /** It was just built and has pictures: a fresh agent has not laid its screens beside them yet (`renderFreshLookKickoff`). */
  look?: 'due';
  /** The change to this stage that waits for the user's yes. */
  waiting: { changeId: string; kind: 'add' | 'drop' | 'edit' } | null;
}

export interface GamePlanFileState {
  /** `changed`: edited since the daemon last wrote it. During a turn that is the agent's own edit. */
  status: 'same' | 'missing' | 'changed' | 'unreadable';
  problem: GamePlanFileProblem | null;
  /** How the app reads the edit, before it is part of the plan. */
  changes: GamePlanDifference[];
  /** The file as this answer read it; null when it is missing. Accepting an edit names it, so the yes is to what was shown. */
  hash: string | null;
  /** `unreadable` through the agent's own last edit, which it repairs in its next turn. */
  byAgent?: boolean;
}

export interface GamePlanView {
  locale: GamePlanLocale;
  about: string;
  rest: string;
  stages: GameStageView[];
  /** The stage the user opened again, or else the one being built, being tried, or next. Null once all are done. */
  currentStageId: string | null;
  /** Newest first. */
  changes: GamePlanChangeView[];
  /** Progress was worked out from the chats of a game approved before the app kept it. */
  fromChats: boolean;
  /** The engine has no play test, so the user's own try is the check. */
  checkedByUser: boolean;
  file: GamePlanFileState;
  /** Where the agent opened a web game to test it, the newest first. Left out while there is none. */
  openings?: GameOpening[];
}

/** POST /api/projects/:id/game-plan/changes/:changeId. The user's alone. */
export interface DecideGamePlanChangeRequest {
  /** `approve` a waiting change, or `take-back` one that is not built. */
  decision: 'approve' | 'take-back';
  /** With `approve`: the change's `after` as it was shown. The daemon refuses the yes when the change asks for something else by now. */
  after?: GamePlanChangeText | null;
}

/** POST /api/projects/:id/game-plan/stages/:stageId. The user's alone. */
export interface MarkGameStageRequest {
  /** False reopens a finished stage. */
  finished: boolean;
}

/** POST /api/projects/:id/game-plan/file. The user's alone: an edit made outside a turn. */
export interface ResolveGamePlanFileRequest {
  /** `accept` makes the edit part of the plan. `restore` writes the app's copy back. */
  resolution: 'accept' | 'restore';
  /** `GamePlanFileState.hash` of the edit the user looked at. `accept` needs it: another edit since then gets a 409. */
  hash?: string;
}

/**
 * Refusals of the three routes above that need words of their own:
 * - `GAME_PLAN_FULL`: the plan has the most stages it can have. A stage has to go first.
 * - `GAME_PLAN_NEEDS_STAGE`: the plan would have no stage left.
 * - `GAME_PLAN_NO_BUILT_NOTE`: the agent has not written down yet how the stage came out.
 */
export const GAME_PLAN_REFUSALS = ['GAME_PLAN_FULL', 'GAME_PLAN_NEEDS_STAGE', 'GAME_PLAN_NO_BUILT_NOTE'] as const;
export type GamePlanRefusal = (typeof GAME_PLAN_REFUSALS)[number];

/** Answer of the three routes above. */
export interface GamePlanViewResponse {
  view: GamePlanView;
}

/**
 * POST /api/projects/:id/game-plan/edit. For a Plan mode turn, which cannot write files:
 * replaces one passage of the plan file. A building turn edits the file itself.
 */
export interface EditGamePlanRequest {
  /** Text that occurs exactly once in the file. */
  find: string;
  replace: string;
}

export interface EditGamePlanResponse {
  file: GamePlanFileState;
}

/** Thin signal on `/api/projects/:id/events`: the plan, its progress or its changes moved on. Read it again. */
export interface GamePlanChangedSsePayload {
  type: 'game-plan-changed';
  projectId: string;
  at: number;
}

/** Engines `pixo game playtest` can play. */
export const GAME_PLAYTEST_ENGINES: readonly GameEngineId[] = ['phaser', 'threejs', 'web-generic', 'godot'];

export function gameEngineHasPlaytest(engine: GameEngineId | null | undefined): boolean {
  return GAME_PLAYTEST_ENGINES.includes(engine as GameEngineId);
}

/** The plan as far as the user said yes: no waiting stage, and the earlier text where a change waits. */
export function gamePlanInForce(document: GamePlanDocument, changes: readonly Pick<GamePlanChange, 'kind' | 'state' | 'stageId' | 'before'>[]): GamePlanDocument {
  const waiting = changes.filter(change => change.state === 'waiting');
  const added = new Set(waiting.filter(change => change.kind === 'add').map(change => change.stageId));
  const edited = new Map<string | null, GamePlanChangeText>(waiting.flatMap(change => change.kind === 'edit' && change.before ? [[change.stageId, change.before]] : []));
  return {
    ...document,
    stages: document.stages.filter(stage => !added.has(stage.id)).map(stage => {
      const before = edited.get(stage.id);
      return before ? { ...stage, title: before.title ?? stage.title, body: before.text } : stage;
    }),
  };
}

/** `阶段 2 / 共 4：标题`, the label a build reply opens with. */
export function gameStageLabel(stage: Pick<GameStageView, 'number' | 'title'>, total: number, locale: GamePlanLocale): string {
  return locale === 'zh-CN' ? `阶段 ${stage.number} / 共 ${total}：${stage.title}` : `Stage ${stage.number} of ${total}: ${stage.title}`;
}

/** The screens of a stage that lack something beside their picture, the biggest gap first. */
export function gameStageGaps(stage: Pick<GameStageView, 'screens'>): Array<GameScreenView & { lacks: string }> {
  return stage.screens.filter((screen): screen is GameScreenView & { lacks: string } => Boolean(screen.lacks)).sort((a, b) => (a.gap ?? 0) - (b.gap ?? 0));
}

export const approvedGameStages = (view: Pick<GamePlanView, 'stages'>) => view.stages.filter(stage => stage.number !== null);

/** What the app writes into the file beside the plan's own text, in the plan's language. */
export function gameScreenText({ check, faults }: Pick<GameScreenView, 'check' | 'faults'>, locale: GamePlanLocale): string {
  if (locale === 'zh-CN') return { none: '还没对比', 'no-picture': '图片不在项目里', compared: '对比过，没量出问题', faults: `对比后有 ${faults} 处问题` }[check];
  return { none: 'not compared yet', 'no-picture': 'its picture is not in the project', compared: 'compared, nothing measured as wrong', faults: `${faults} ${faults === 1 ? 'problem' : 'problems'} in the last comparison` }[check];
}

export function gamePlanFileNotes(view: Pick<GamePlanView, 'locale' | 'stages' | 'changes'>) {
  const zh = view.locale === 'zh-CN';
  const states: Record<GameStageState, string> = zh
    ? { todo: '还没开始', doing: '正在做', ready: '做好了，等用户试玩', done: '已完成' }
    : { todo: 'not started', doing: 'being built', ready: 'built, the user is trying it', done: 'finished' };
  const waits = zh
    ? { add: '等用户同意加上这个阶段，同意前不要做', drop: '用户还没同意去掉这个阶段', edit: '这里的改动等用户同意，同意前按原来的内容做' }
    : { add: 'waits for the user\'s yes to add it. Do not build it before', drop: 'waits for the user\'s yes to drop it', edit: 'this change waits for the user\'s yes. Build the earlier version until then' };
  const kinds: Record<GamePlanDifference['kind'], (title: string) => string> = zh
    ? { add: t => `加了阶段「${t}」`, drop: t => `去掉阶段「${t}」`, edit: t => `改了阶段「${t}」`, about: () => '改了游戏说明', rest: () => '改了阶段后面的内容', order: () => '调整了阶段顺序' }
    : { add: t => `Added stage "${t}"`, drop: t => `Dropped stage "${t}"`, edit: t => `Changed stage "${t}"`, about: () => 'Changed the description of the game', rest: () => 'Changed the notes after the stages', order: () => 'Changed the order of the stages' };
  const outcomes: Record<GamePlanChangeState, string> = zh
    ? { waiting: '等用户同意', applied: '已写进计划', built: '已做好', 'taken-back': '已撤回', undone: '那一轮已撤销，没有做' }
    : { waiting: 'waiting for the user\'s yes', applied: 'in the plan', built: 'built', 'taken-back': 'taken back', undone: 'its turn was undone, not done' };
  const quote = (text: string) => zh ? `用户说：「${text}」` : `The user said: "${text}"`;
  return {
    intro: zh
      ? ['这是这个游戏的计划。想改计划，在聊天里告诉 AI 就行。', '以「> OpenPixo:」开头的行和最后的改动记录由 OpenPixo 写。']
      : ['This is the plan of this game. To change it, tell the AI in chat.', 'OpenPixo writes the lines that start like this one, and the list of changes at the end.'],
    stages: Object.fromEntries(view.stages.map(stage => [stage.id, [
      ...(stage.waiting?.kind === 'add' ? [] : [states[stage.state]]),
      ...(stage.waiting ? [waits[stage.waiting.kind]] : []),
    ]])),
    unnumbered: new Set(view.stages.filter(stage => stage.number === null).map(stage => stage.id)),
    changes: view.changes.map(change => [
      zh ? `${kinds[change.kind](change.title)}（${outcomes[change.state]}）。` : `${kinds[change.kind](change.title)} (${outcomes[change.state]}).`,
      ...(change.request?.text ? [quote(change.request.text.replace(/<!--|-->/gu, ''))] : []),
    ].join(zh ? '' : ' ')),
  };
}
