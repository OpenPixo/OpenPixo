// Plain state and commands keep a copied project's rules independent of Phaser.
export type State = Record<string, unknown>;
export type Action = { id: string; label: string; cell?: number };
export interface GameKit {
  title: string;
  state(): State;
  actions(): Action[];
  act(id: string): void;
  save(): string;
  load(saved: string): void;
}
export interface Rules {
  createKit(config?: State): GameKit;
  demoSteps: readonly string[];
}

const kits = ['deckbuilder', 'tower-defense', 'farming', 'rpg', 'tactics', 'management'] as const;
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
