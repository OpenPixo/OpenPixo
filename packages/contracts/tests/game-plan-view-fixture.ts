import { gamePlanDocument, gameStagePictures, gameStageScreenLacks, type GamePlanDocument } from '../src/api/game-plan-file.js';
import { gamePlanInForce, type GamePlanChange, type GamePlanChangeView, type GamePlanView, type GameScreenView, type GameStageMissing, type GameStageState } from '../src/api/game-plan-record.js';

/** Two made-up games, taken apart the way an approval does it. */
export const orchard = () => gamePlanDocument(`Step 4 of 5: Plan

# Night Orchard

You pick glowing fruit before the owls wake.

Stage 1: Pick one tree

A tree, a basket and one sleeping owl.

Pictures: 5

Stage 2: The owls wake

Owls that hear you, and a place to hide.

Pictures: 4

Stage 3: Finish the game

Title, pause and endings.

## Art

Nine pictures in all.

Ready for approval.`)!;

export const ferry = () => gamePlanDocument(`第 4 步 / 共 5 步：计划

《雾港渡轮》：你在大雾里靠声音把渡轮开进港。

阶段 1：先开进一次港

海面、渡轮和一座雾钟。

图片：5

阶段 2：别的船

会鸣笛的渔船，听声音避开。

---

一共九张图。

等待批准。`)!;

export interface PlanViewFacts extends Partial<Omit<GamePlanView, 'changes' | 'stages'>> {
  /** How far the stages have come; the rest are not started. */
  states?: Record<string, GameStageState>;
  missing?: Record<string, GameStageMissing[]>;
  /** Stages a turn that was stopped changed after they were called complete. */
  stopped?: string[];
  /** How a screen's picture stands beside the game, by its path. */
  screens?: Record<string, Pick<GameScreenView, 'check' | 'faults'>>;
  /** Newest first, as the daemon sends them. One agreed for a begun stage is still to be built, unless `work` says otherwise. */
  changes?: Array<GamePlanChange & Pick<GamePlanChangeView, 'work'>>;
}

/** The daemon's view of a plan, so a test names only what matters to it. */
export function planView(document: GamePlanDocument, { states = {}, missing = {}, stopped = [], screens = {}, changes = [], ...facts }: PlanViewFacts = {}): GamePlanView {
  const inForce = gamePlanInForce(document, changes).stages;
  const begun = inForce.filter(stage => states[stage.id] === 'doing' || states[stage.id] === 'ready');
  return {
    locale: document.locale,
    about: document.about,
    rest: document.rest,
    stages: document.stages.map(stage => {
      const at = inForce.findIndex(item => item.id === stage.id);
      const shown = inForce[at] ?? stage;
      const waiting = changes.find(change => change.state === 'waiting' && change.stageId === stage.id);
      return {
        id: stage.id, number: at < 0 ? null : at + 1, title: shown.title, text: shown.body, pictures: gameStagePictures(shown),
        screens: gameStageScreenLacks({ ...stage, body: shown.body }).map(({ lacks, ...screen }) => ({ ...screen, ...(screens[screen.target] ?? { check: 'none' as const, faults: 0 }), ...(lacks === null ? {} : { lacks }) })), built: stage.built ?? null,
        state: states[stage.id] ?? 'todo', missing: missing[stage.id] ?? [],
        ...(stopped.includes(stage.id) ? { stopped: true as const } : {}),
        waiting: waiting ? { changeId: waiting.id, kind: waiting.kind as 'add' | 'drop' | 'edit' } : null,
      };
    }),
    currentStageId: (begun.at(-1) ?? inForce.find(stage => !states[stage.id]))?.id ?? null,
    changes: changes.map(change => ({ ...(change.state === 'applied' && change.kind === 'edit' && states[change.stageId!] ? { work: 'build' as const } : {}), ...change, canTakeBack: change.state === 'waiting' })),
    fromChats: false,
    checkedByUser: false,
    file: { status: 'same', problem: null, changes: [], hash: null },
    ...facts,
  };
}

let made = 0;
/** One change; `asked` is the user's message it came from. */
export function planChange(change: Pick<GamePlanChange, 'kind' | 'state'> & Partial<GamePlanChange & Pick<GamePlanChangeView, 'work'>>, asked?: string): GamePlanChange & Pick<GamePlanChangeView, 'work'> {
  return {
    id: `c${made += 1}`, at: made, runId: 'run-1', stageId: null, title: '', before: null, after: null,
    request: asked === undefined ? null : { messageId: 'm1', conversationId: 'k1', text: asked },
    ...change,
  };
}
