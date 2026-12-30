import { useEffect, useState, type RefObject } from 'react';

/** The card that waits for the user: the last open question, or an approval. */
export function waitingCard(log: HTMLElement): HTMLElement | null {
  const run = log.querySelector<HTMLElement>('[data-awaits-approval="run"]');
  return run ?? [...log.querySelectorAll<HTMLElement>('[data-form-id][data-state="pending"], [data-awaits-approval="art"]')].at(-1) ?? null;
}

/** How much of the card has to show, so that a sliver at the edge does not count as seen. */
const EDGE_PX = 48;

/**
 * Whether the card that waits for the user is on screen. The status line offers the way to it only when it is not:
 * a button to a card right above it was one more thing to press for the same step. Without an observer (jsdom)
 * the way is always offered.
 */
export function useWaitingCardInView(logRef: RefObject<HTMLElement | null>, waiting: boolean): boolean {
  const observable = typeof IntersectionObserver !== 'undefined';
  const [inView, setInView] = useState(observable);
  useEffect(() => {
    const log = logRef.current;
    if (!waiting || !log || !observable) return undefined;
    let card: HTMLElement | null = null;
    const observer = new IntersectionObserver((entries) => setInView(entries.at(-1)!.isIntersecting), { root: log, rootMargin: `-${EDGE_PX}px 0px` });
    // Scrolled far away, the card is not drawn at all. Nothing streams while it waits, so this seldom runs.
    const follow = () => {
      const next = waitingCard(log);
      if (next === card && next) return;
      if (card) observer.unobserve(card);
      card = next;
      if (card) observer.observe(card);
      else setInView(false);
    };
    follow();
    const drawn = new MutationObserver(follow);
    drawn.observe(log, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      drawn.disconnect();
      setInView(true);
    };
  }, [logRef, waiting, observable]);
  return inView;
}
