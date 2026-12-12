/**
 * What is on screen, for playtests: `window.storyKit.state()` in the browser
 * console, or from a Playwright script. Read-only; it never changes the game.
 */
export interface InspectState {
  screen: 'title' | 'story' | 'pause' | 'settings';
  [key: string]: unknown;
}

const providers = new Map<string, () => Record<string, unknown>>();

export function provide(screen: InspectState['screen'], state: () => Record<string, unknown>): void {
  providers.set(screen, state);
}

export function withdraw(screen: InspectState['screen']): void {
  providers.delete(screen);
}

declare global {
  interface Window {
    storyKit: { state(): InspectState[] };
    openpixoState(): Record<string, unknown>;
  }
}

/** One entry per screen showing, the topmost last. */
window.storyKit = {
  state: () => [...providers].map(([screen, state]) => ({ screen, ...state() }) as InspectState),
};

/** Keep captures small, even when dialogue, variables or the log are long. */
window.openpixoState = () => {
  const screen = [...providers.keys()].at(-1);
  const story = providers.get('story')?.();
  if (!story) return { screen, choice: 0, branch: 0, reloads: 0, ended: false };
  const { label, index, choice, branch, reloads, ending } = story;
  return { screen, label, index, choice, branch, reloads, ended: Boolean(ending), ending: (ending as { id: string } | null)?.id ?? '' };
};
