/**
 * Who gets the keys. The game runs in a frame of its own and hears a key only while that frame has the focus. A click on one
 * of the app's buttons takes it away: after Run it stayed on the button, which was Stop by then, so Space stopped the game
 * instead of jumping, and Enter after "enlarge" made the window small again (first-time user, 2026-12-30).
 */
export const FRAME = 'iframe[data-testid="panel-game-frame"]';

/** Never from somebody who writes. */
function writing(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && (active.isContentEditable || active.matches('input, textarea, select, [contenteditable="true"]'));
}

/** Gives the keys to the game on screen. False: there is none, or the user is writing. */
export function giveKeysToGame(frame: HTMLElement | null = document.querySelector<HTMLElement>(FRAME)): boolean {
  if (!frame || writing() || frame.closest('[hidden]')) return false;
  frame.focus();
  return document.activeElement === frame;
}

/** After a click beside the game. Somebody who works the app with the keyboard keeps their place: such a click has no `detail`. */
export function giveKeysAfterClick(event: { detail: number }): void {
  if (event.detail > 0) giveKeysToGame();
}
