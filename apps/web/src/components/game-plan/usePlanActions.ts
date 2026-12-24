import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Dict } from '../../i18n/types';
import { planFailureKey } from './plan-text';

/**
 * One of the user's own decisions at a time: what is under way, why the last one failed, what it did.
 * `moved` says what else than the plan moved on under the button.
 *
 * Buttons are disabled while a decision is saved, and the pressed one is often gone with what it
 * decided. Either way the browser drops the focus: it goes back to the button, or to `next` when
 * the button is gone, unless the user has gone on to something else.
 *
 * `moment` changes with whatever lets the user decide or not. Why a decision failed is about
 * the moment it was made, so a new one takes the words off the page.
 */
export function usePlanActions(next: RefObject<HTMLElement>, moment: boolean) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<keyof Dict | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [ended, setEnded] = useState(0);
  const pressed = useRef<HTMLElement | null>(null);
  const act = useCallback(async (work: () => Promise<unknown>, said: string, moved?: keyof Dict) => {
    const focused = document.activeElement;
    pressed.current = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    setSaving(true);
    setFailed(null);
    setDone(null);
    try {
      await work();
      setDone(said);
    } catch (error) {
      console.warn('Failed to change the plan', error);
      setFailed(planFailureKey(error, moved));
    } finally {
      setSaving(false);
      setEnded((count) => count + 1);
    }
  }, []);
  useEffect(() => {
    const from = pressed.current;
    pressed.current = null;
    if (!from || (document.activeElement && document.activeElement !== document.body)) return;
    (from.isConnected ? from : next.current)?.focus({ preventScroll: true });
  }, [ended, next]);
  useEffect(() => { setFailed(null); }, [moment]);
  return { saving, failed, done, act };
}

export type PlanAct = ReturnType<typeof usePlanActions>['act'];

/** Why the user cannot press the plan's buttons right now, and where the page says so. */
export interface PlanLock {
  disabled: boolean;
  title?: string;
  'aria-describedby'?: string;
}
