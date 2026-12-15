// Plain state and commands keep a copied project's rules independent of Phaser.
export type State = Record<string, unknown>;
export type Action = { id: string; label: string; cell?: number };
export interface GameKit {
  title: string;
  state(compact?: boolean): State;
  actions(): Action[];
  act(id: string, slot?: number): void;
  save(): string;
  load(saved: string): void;
}
export interface Rules {
  createKit(config?: State, modules?: State): GameKit;
  demoSteps: readonly string[];
}

const kits = ['deckbuilder', 'tower-defense', 'farming', 'rpg', 'tactics', 'management', 'survival-craft'] as const;
export type KitId = typeof kits[number];

export function selectedKit(modules: unknown): KitId | undefined {
  if (!Array.isArray(modules)) return;
  return kits.find(id => modules.includes(id));
}

/** Binding Enter to the suggested legal action makes a walkthrough replayable with ordinary input. */
export function commands(kit: GameKit, suggested?: string): Action[] {
  const actions = [...kit.actions()];
  const index = actions.findIndex(action => action.id === suggested);
  if (index > 0) actions.unshift(...actions.splice(index, 1));
  return actions;
}

// Optional modules are copied only when selected. Keep a plain starter buildable without them.
type BoardQuest = {
  act(action: string): void;
  state(): { progress: number; total: number; next: string | null; claimed: boolean; seals: number };
  save(): State;
};
interface BoardModules extends State {
  quests?: { createBoardQuest(steps: readonly string[], modules: State, saved?: unknown): BoardQuest };
  persistence?: {
    saveModules(modules: State): string;
    loadModules(json: string, validators: Record<string, (value: unknown) => boolean>): State;
  };
}

/** Save/load counters belong to the running browser session, never to a save or an undo. */
export function createBoardSession(rules: Rules, config: State = {}, modules: BoardModules = {}) {
  const { quests, persistence } = modules;
  const objectives = rules.demoSteps.filter(action => action !== 'reload');
  const makeQuest = (saved?: unknown) => quests?.createBoardQuest(objectives, modules, saved);
  const makeGame = () => rules.createKit(config, modules);
  let game = makeGame();
  let quest = makeQuest();
  let step = 0;
  let saves = 0;
  let loads = 0;
  const validStep = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= rules.demoSteps.length;
  function readSave(raw: string) {
    const parsed = JSON.parse(raw.replace(/^\uFEFF/u, ''));
    // Previous starters stored only the rules and the next suggested action.
    const legacy = parsed && Object.hasOwn(parsed, 'save') && Object.hasOwn(parsed, 'step') && Object.keys(parsed).length === 2;
    const data = persistence && !legacy ? persistence.loadModules(raw, {
      save: value => typeof value === 'string', step: validStep,
      ...(quests && { quest: (value: unknown) => value !== null && typeof value === 'object' }),
    }) : parsed;
    if (typeof data?.save !== 'string' || !validStep(data.step)
      || (!legacy && Boolean(quests) !== Object.hasOwn(data, 'quest'))) throw new RangeError('Invalid board save');
    return data;
  }
  return {
    get title() { return game.title; },
    state(): State & { saves: number; loads: number; quest?: ReturnType<BoardQuest['state']> } {
      return { ...game.state(true), saves, loads, ...(quest && { quest: quest.state() }) };
    },
    actions: () => commands(game, rules.demoSteps[step]),
    act(id: string, slot?: number) {
      game.act(id, slot);
      if (id === 'restart') {
        step = 0;
        quest = makeQuest();
      } else {
        quest?.act(id);
        if (id === rules.demoSteps[step]) step++;
      }
    },
    restart() {
      game = makeGame();
      quest = makeQuest();
      step = 0;
    },
    save(storage: Pick<Storage, 'setItem'>, key: string) {
      const data = { save: game.save(), step, ...(quest && { quest: quest.save() }) };
      storage.setItem(key, persistence ? persistence.saveModules(data) : JSON.stringify(data));
      saves++;
    },
    load(storage: Pick<Storage, 'getItem'>, key: string) {
      const raw = storage.getItem(key);
      if (!raw) throw new Error('Save a game first');
      const data = readSave(raw);
      const restored = makeGame();
      restored.load(data.save);
      const restoredQuest = makeQuest(data.quest);
      game = restored;
      quest = restoredQuest;
      step = data.step;
      loads++;
    },
  };
}
