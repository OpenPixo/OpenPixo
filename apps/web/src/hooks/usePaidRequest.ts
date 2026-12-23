import { useCallback, useRef, useState } from 'react';
import { randomUUID } from '../utils/uuid';
import { refreshOpenPixoCredits } from './useOpenPixoAccount';

/**
 * What one press of a paid button buys. Anything in `what` that changes makes it another order with a
 * number of its own; anything that does not change what is paid for (a character's name, which can
 * be changed for free later) stays out, or a retry with another name would pay twice.
 */
export interface PaidOrder {
  /** What is made and for which game: words, picture, options, project. Plain data, and `File`s. */
  what: unknown;
  /**
   * The price on the button. Null when a quote fixes it, since the quote is then the order's number.
   * Another price is not another order while an earlier press has no answer: that one is asked about first.
   */
  price: number | null;
}

/** A price held for the user. Its id is the order's number: it pays for one order, once. */
export interface PaidQuote { quoteId: string; expiresAt: string }

/** How one service's failures are read. */
export interface PaidAnswers {
  /** No answer, or one that leaves open whether the order was placed. */
  unanswered: (error: unknown) => boolean;
  /** A refusal of the number itself: it can never be used again. */
  numberRefused?: (error: unknown) => boolean;
}

export type PaidResult<T> =
  | { kind: 'paid'; value: T }
  /** An order from here is still on its way: nothing was sent. */
  | { kind: 'running' }
  /** The price is no longer held: nothing was sent. */
  | { kind: 'expired' }
  /** It may have been placed. The same order again goes out under the same number and is paid for once. */
  | { kind: 'unanswered'; error: unknown }
  /**
   * Not placed by this press. `earlier` is about an earlier press of the same order that got no answer:
   * `open` when it still may have been placed (its number is kept), `lost` when its number is gone,
   * so the next press would be a new order.
   */
  | { kind: 'refused'; error: unknown; earlier: 'none' | 'open' | 'lost' };

interface Unanswered { number: string; price: number | null; quote?: PaidQuote | undefined }

/**
 * Orders sent and not answered yet, or never, by what they buy. They outlive the screen that sent them: closing
 * a dialog or leaving a page and pressing the same thing again must not order it twice.
 */
const unansweredOrders = new Map<string, Unanswered>();

/** Test seam: forget the orders of earlier cases. */
export function forgetPaidRequestsForTests(): void {
  unansweredOrders.clear();
}

/** The same order, the same string: keys sorted, and a picture by what the disk says about it, so choosing the same file again changes nothing. */
export function orderKey(value: unknown): string {
  return JSON.stringify(value, (_name, entry: unknown) => {
    if (typeof File !== 'undefined' && entry instanceof File) return ['file', entry.name, entry.type, entry.size, entry.lastModified];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  });
}

/**
 * The one way a button spends credits: pay once, however often it is pressed.
 *
 * Every order has a number, and the service places one order per number. The number is kept while
 * nobody knows whether the order was placed and dropped once there is an answer. A refused retry
 * says nothing about the press before it, so the number stays then too. The cloud remains the
 * authority on what is paid; this only makes sure it is asked about the same order.
 */
export function usePaidRequest<Q extends PaidQuote = PaidQuote>(answers: PaidAnswers) {
  const [busy, setBusy] = useState(false);
  /** Set at once, unlike `busy`, so two presses before the next render are still one order. */
  const running = useRef(false);

  /** This order was sent, maybe at another price, and got no answer: its quote, if it had one, still pays for it. Null while this button waits for one. */
  const unanswered = useCallback((order: PaidOrder): { quote: Q | undefined } | null => {
    const open = running.current ? undefined : unansweredOrders.get(orderKey(order.what));
    // A quote was stored by `pay` for this very order, so it has the type this caller gave it.
    return open ? { quote: open.quote as Q | undefined } : null;
  }, []);

  /**
   * Sends the order under its number, with the price that was on the button, so nothing is paid at another one.
   * After a press without an answer that is the price of that press: the service then answers the order it
   * already has, or says that the price changed and nothing was placed. Only then does the new price count.
   * `quote`: the price the user agreed to, when one is held for them.
   */
  const pay = useCallback(async <T,>(order: PaidOrder, send: (number: string, price: number | null) => Promise<T>, quote?: Q): Promise<PaidResult<T>> => {
    if (running.current) return { kind: 'running' };
    const key = orderKey(order.what), open = unansweredOrders.get(key);
    // An unanswered order is asked about even when its price has run out: it may be paid already.
    if (!open && quote && Date.parse(quote.expiresAt) <= Date.now()) return { kind: 'expired' };
    const sent: Unanswered = open ?? { number: quote?.quoteId ?? randomUUID(), price: order.price, quote };
    running.current = true;
    setBusy(true);
    // Before the answer, so the same thing asked for from another screen meanwhile is this order too.
    unansweredOrders.set(key, sent);
    try {
      const value = await send(sent.number, sent.price);
      unansweredOrders.delete(key);
      return { kind: 'paid', value };
    } catch (error) {
      if (answers.unanswered(error)) { unansweredOrders.set(key, sent); return { kind: 'unanswered', error }; }
      if (open && !answers.numberRefused?.(error)) return { kind: 'refused', error, earlier: 'open' };
      unansweredOrders.delete(key);
      return { kind: 'refused', error, earlier: open ? 'lost' : 'none' };
    } finally {
      running.current = false;
      // Also the render that shows what `unanswered` says now.
      setBusy(false);
      void refreshOpenPixoCredits();
    }
  }, [answers]);

  return { busy, pay, unanswered };
}
