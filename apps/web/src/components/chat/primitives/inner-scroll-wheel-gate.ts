/**
 * Boxes inside the transcript that scroll on their own take the wheel only
 * after the reader points at them.
 *
 * A wheel notch scrolls the innermost box under the cursor that can still move
 * that way. During a run the transcript is full of such boxes: command output
 * (104px tall), the thinking window (96px) and code views (280px), each with
 * far more content than it shows. A reader wheeling the chat with a still
 * cursor kept landing on one as it slid underneath, and the box took the
 * notches instead of the chat. Measured on a replayed Codex run: eight notches
 * in a row went into one command box holding 936px of output while the chat
 * stood still. That is "the scroll wheel does not work" during a run.
 *
 * So inside the chat log a box marked `data-chat-inner-scroll` is not
 * wheel-scrollable (its CSS module sets `overflow-y: hidden` there, which
 * still lets the box follow its own tail from code) until the reader engages
 * it: moves the pointer inside it, presses in it, or focuses it. Engagement
 * moves to whatever the pointer moves onto next and ends when the pointer
 * leaves the log.
 *
 * Content sliding under a still cursor is not engagement. The browser updates
 * hover after a scroll without a pointer move of its own (a zero-movement
 * move is ignored), and a pointer move within `WHEEL_GESTURE_QUIET_MS` of a
 * notch that scrolled the chat is a hand resting on the mouse mid-gesture, not
 * a reach for the box.
 *
 * The attribute names are the contract with the CSS modules that own the
 * boxes (`record.module.css`, `CodeView.module.css`).
 */

/** Marks a box that scrolls on its own inside the transcript. */
export const INNER_SCROLL_ATTR = 'data-chat-inner-scroll';
/** Set on the one box the reader has engaged; its CSS lets the wheel in. */
export const WHEEL_ENGAGED_ATTR = 'data-wheel-engaged';
/** A pointer move this soon after a notch that scrolled the chat belongs to that gesture. */
export const WHEEL_GESTURE_QUIET_MS = 400;

/** Spread onto a box that should follow these rules. */
export const innerScrollProps = { [INNER_SCROLL_ATTR]: '' } as const;

/**
 * Wire the gate to one chat log. Returns the detach. Every listener is
 * passive: the gate never cancels input, it only decides which box may take
 * the next notch.
 */
export function attachInnerScrollWheelGate(
  log: HTMLElement,
  now: () => number = () => performance.now(),
): () => void {
  let engaged: Element | null = null;
  let lastChatWheelAt = Number.NEGATIVE_INFINITY;

  const boxAt = (target: EventTarget | null): Element | null => {
    if (!(target instanceof Element)) return null;
    const box = target.closest(`[${INNER_SCROLL_ATTR}]`);
    return box && log.contains(box) ? box : null;
  };
  const engage = (box: Element | null) => {
    if (box === engaged) return;
    engaged?.removeAttribute(WHEEL_ENGAGED_ATTR);
    engaged = box;
    engaged?.setAttribute(WHEEL_ENGAGED_ATTR, '');
  };

  const onPointerMove = (event: PointerEvent) => {
    // Hover updated after a scroll, not the reader's hand.
    if (event.movementX === 0 && event.movementY === 0) return;
    if (now() - lastChatWheelAt < WHEEL_GESTURE_QUIET_MS) return;
    engage(boxAt(event.target));
  };
  const onPointerDown = (event: PointerEvent) => engage(boxAt(event.target));
  const onFocusIn = (event: FocusEvent) => {
    const box = boxAt(event.target);
    if (box) engage(box);
  };
  const onPointerLeave = () => engage(null);
  const onWheel = (event: WheelEvent) => {
    // A notch outside the engaged box is the chat's: the reader is scrolling it.
    if (engaged && event.target instanceof Node && engaged.contains(event.target)) return;
    lastChatWheelAt = now();
  };

  log.addEventListener('pointermove', onPointerMove, { passive: true });
  log.addEventListener('pointerdown', onPointerDown, { passive: true });
  log.addEventListener('pointerleave', onPointerLeave, { passive: true });
  log.addEventListener('focusin', onFocusIn);
  log.addEventListener('wheel', onWheel, { capture: true, passive: true });
  return () => {
    log.removeEventListener('pointermove', onPointerMove);
    log.removeEventListener('pointerdown', onPointerDown);
    log.removeEventListener('pointerleave', onPointerLeave);
    log.removeEventListener('focusin', onFocusIn);
    log.removeEventListener('wheel', onWheel, { capture: true });
    engage(null);
  };
}
