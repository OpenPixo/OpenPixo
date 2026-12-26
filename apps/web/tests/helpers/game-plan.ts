// A made-up game's plan as the daemon reports it, for tests of what the panel does with one.
import type { GamePlanChange, GamePlanFileState, GamePlanView, GameStageView } from '@openpixo/contracts';

type Change = GamePlanView['changes'][number];

export function planStage(id: string, over: Partial<GameStageView> = {}): GameStageView {
  return {
    id, number: Number(id.slice(1)), title: `Stage title ${id}`, text: `What ${id} builds.`, pictures: null, screens: [], built: null,
    state: 'todo', missing: [], waiting: null, ...over,
  };
}

/** The plan's file; as the daemon last wrote it unless the test says otherwise. */
export const planFile = (over: Partial<GamePlanFileState> = {}): GamePlanFileState => ({ status: 'same', problem: null, changes: [], hash: 'h1', ...over });

/** Four stages of a lighthouse game: two finished, the third being built. */
export function planView(over: Partial<GamePlanView> = {}): GamePlanView {
  return {
    locale: 'en',
    about: 'You keep a **lighthouse** running through the storm.',
    rest: 'Music: calm piano.',
    stages: [
      planStage('s1', { title: 'The lamp', state: 'done', built: 'The lamp turns with the mouse.' }),
      planStage('s2', { title: 'The boats', state: 'done' }),
      planStage('s3', { title: 'The storm', state: 'doing', text: 'Waves rise.\n\n- Rain\n- Thunder', pictures: 3 }),
      planStage('s4', { title: 'The ending', pictures: 0 }),
    ],
    currentStageId: 's3',
    changes: [],
    fromChats: false,
    checkedByUser: false,
    file: planFile(),
    ...over,
  };
}

export function planChange(id: string, over: Partial<Change> = {}): Change {
  const change: GamePlanChange = {
    id, kind: 'edit', stageId: 's3', title: 'The storm', state: 'applied', at: 1, runId: `run-${id}`,
    before: { title: 'The storm', text: 'Waves rise.' }, after: { title: 'The storm', text: 'Waves rise and fall.' },
    request: { messageId: `m-${id}`, conversationId: 'c1', text: `words of ${id}` },
  };
  return { ...change, canTakeBack: false, ...over };
}

/** The plan with a new stage, a dropped one and a bigger one that all wait for the user's yes. */
export function waitingPlanView(): GamePlanView {
  const base = planView();
  return {
    ...base,
    stages: [
      base.stages[0]!,
      base.stages[1]!,
      { ...base.stages[2]!, waiting: { changeId: 'c3', kind: 'edit' } },
      { ...base.stages[3]!, waiting: { changeId: 'c2', kind: 'drop' } },
      planStage('s5', { number: null, title: 'The whale', text: 'A whale carries lost boats home.', pictures: 2, waiting: { changeId: 'c1', kind: 'add' } }),
    ],
    changes: [
      planChange('c3', { state: 'waiting', canTakeBack: true, after: { title: 'The storm', text: 'Waves rise, with a lightning show.' }, pictures: { before: 3, after: 8 },
        request: { messageId: 'm3', conversationId: 'c1', text: 'make the storm scarier' } }),
      planChange('c2', { kind: 'drop', stageId: 's4', title: 'The ending', state: 'waiting', canTakeBack: true, before: { title: 'The ending', text: 'What s4 builds.' }, after: null,
        request: { messageId: 'm2', conversationId: 'c1', text: 'no ending please' } }),
      planChange('c1', { kind: 'add', stageId: 's5', title: 'The whale', state: 'waiting', canTakeBack: true, before: null, after: { title: 'The whale', text: 'A whale carries lost boats home.' },
        request: { messageId: 'm1', conversationId: 'c1', text: 'can we have a whale' } }),
    ],
  };
}
