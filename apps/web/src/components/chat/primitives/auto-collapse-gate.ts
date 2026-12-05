/**
 * When an automatic collapse may run without moving what the reader is looking at.
 *
 * During a run the execution record folds itself as work finishes: a tool row
 * when its call returns, a step drawer when the next step starts, the whole
 * record when the run concludes. Each fold makes the chat shorter, and a fold
 * the reader did not ask for must not move what they are reading.
 *
 * ## Away from the bottom: wait
 *
 * A reader who has scrolled even a little way up gets clamped: once the chat
 * gets shorter than their position, the browser pulls `scrollTop` down to the
 * new bottom and the view snaps upward — often while they are scrolling down.
 * Measured in a real browser: one notch down moved the view about 370px up. So
 * while the reader is away (the gate is closed) an automatic fold waits.
 *
 * ## At the bottom: wait until the element is out of sight
 *
 * Following the bottom does not make a fold harmless. The bottom pin keeps the
 * newest line in place, so everything above a fold that is on screen slides
 * down into view. Measured on a replayed Codex run with the reader following:
 * a finished step drawer folded from 1,517px to 34px when the next step
 * started, and the middle of the view jumped to the reader's own message at
 * the top of the turn. Folds held while the reader was away did the same, all
 * at once, the moment they came back to the bottom. That is "when I scroll to
 * the bottom the view jumps back up".
 *
 * So the owner also says whether folding a given element leaves the view
 * alone (`leavesViewAlone`): in the chat panel, when the element is wholly
 * outside the visible part of the log, or while the new turn is pinned to the
 * top, where that motion is the point. New output keeps pushing a finished
 * drawer up; once it has left the viewport it folds there, and the bottom pin
 * absorbs it without a visible move.
 *
 * A fold the user makes by hand is never held. Outside a chat panel there is
 * no reader to protect, so the default gate always lets a fold run and every
 * caller behaves as it did before.
 */
import { createContext, useContext, useEffect, type RefObject } from 'react';

export interface AutoCollapseGate {
  /** Is the reader where folds may run at all (following, or the turn pinned on top)? */
  allows(): boolean;
  /** May an automatic collapse of this element run now? */
  mayFold(element: Element | null): boolean;
  /** Called whenever the answers may have changed. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export const ALWAYS_ALLOW_AUTO_COLLAPSE: AutoCollapseGate = {
  allows: () => true,
  mayFold: () => true,
  subscribe: () => () => undefined,
};

export const AutoCollapseGateContext = createContext<AutoCollapseGate>(ALWAYS_ALLOW_AUTO_COLLAPSE);

/**
 * A gate backed by predicates the owner re-reads. The owner calls `notify()`
 * after anything that can change the answers — a scroll, a resize, a change
 * of follow intent — since each can carry a waiting element out of sight.
 * Waiting folds unsubscribe as soon as they run, so with nothing waiting a
 * call costs one predicate read.
 */
export function createAutoCollapseGate(
  allows: () => boolean,
  leavesViewAlone: (element: Element) => boolean = () => true,
): AutoCollapseGate & { notify(): void } {
  const listeners = new Set<() => void>();
  return {
    allows,
    mayFold(element) {
      if (!allows()) return false;
      // Nothing mounted to measure: there is nothing on screen to move either.
      return element == null || leavesViewAlone(element);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      if (listeners.size === 0 || !allows()) return;
      for (const listener of [...listeners]) listener();
    },
  };
}

/**
 * The element lies wholly above or below the scroller's visible box, so
 * folding it changes nothing the reader can see.
 */
export function isOutsideVisibleLog(
  viewport: Pick<DOMRect, 'top' | 'bottom'>,
  element: Pick<DOMRect, 'top' | 'bottom'>,
): boolean {
  return element.bottom <= viewport.top || element.top >= viewport.bottom;
}

/**
 * Follows a lifecycle-driven open state: opens at once, folds only when the
 * gate lets this element fold (`elementRef`, read when the fold is due).
 * `userToggled` ends the following for good, as before.
 */
export function useLifecycleOpen(
  lifecycleOpen: boolean | null | undefined,
  userToggled: boolean,
  setOpen: (open: boolean) => void,
  elementRef?: RefObject<Element | null>,
): void {
  const gate = useContext(AutoCollapseGateContext);
  useEffect(() => {
    if (lifecycleOpen == null || userToggled) return undefined;
    const element = () => elementRef?.current ?? null;
    if (lifecycleOpen || gate.mayFold(element())) {
      setOpen(lifecycleOpen);
      return undefined;
    }
    const unsubscribe = gate.subscribe(() => {
      if (!gate.mayFold(element())) return;
      unsubscribe();
      setOpen(false);
    });
    return unsubscribe;
  }, [elementRef, gate, lifecycleOpen, setOpen, userToggled]);
}
