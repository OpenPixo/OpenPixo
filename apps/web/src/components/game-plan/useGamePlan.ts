import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { DecideGamePlanChangeRequest, GamePlanView, ResolveGamePlanFileRequest } from '@openpixo/contracts';
import {
  decideGamePlanChange,
  fetchGamePlan,
  GamePlanRequestError,
  markGameStage,
  resolveGamePlanFile,
} from '../../state/game-plan';
import { CHECKPOINT_RESTORED } from '../checkpoints/client';

/**
 * One plan per project, shared by every surface that shows it: the Plan view, its badge
 * and the strip above the composer. A decision made in one is seen by the others at once.
 *
 * The entry lives while anything shows the project, so a project left and reopened reads
 * afresh. `version` counts answers: a read that started before a decision and lands after
 * it would put the old plan back, so it is dropped.
 */
interface Entry {
  snapshot: GamePlanSnapshot;
  listeners: Set<() => void>;
  /** Surfaces that may ask the daemon. With none, a signal to read again is ignored. */
  readers: number;
  inflight: Promise<void> | null;
  /** Something moved on while a read was under way, so its answer may be old. */
  again: boolean;
  version: number;
}

interface GamePlanSnapshot {
  /** Null while planning, or for a game whose plan has no numbered stages. */
  view: GamePlanView | null;
  /** The daemon answered at least once, or could not. Until then `view: null` says nothing. */
  settled: boolean;
  /** Counts the answers, so a surface can tell one that came after a turn from the one before it. */
  answers: number;
}

/** A daemon that is busy or starting refuses a read for a moment: how long to wait before each further try. */
const RETRY_AFTER_MS = [1_000, 3_000];
/** All tries together. The daemon answers only once the turn before is settled, which can take over ten seconds. */
const READ_LIMIT_MS = 30_000;

const NOTHING_YET: GamePlanSnapshot = { view: null, settled: false, answers: 0 };
const entries = new Map<string, Entry>();

function entryFor(projectId: string): Entry {
  let entry = entries.get(projectId);
  if (!entry) {
    entry = { snapshot: NOTHING_YET, listeners: new Set(), readers: 0, inflight: null, again: false, version: 0 };
    entries.set(projectId, entry);
  }
  return entry;
}

function publish(entry: Entry, snapshot: GamePlanSnapshot): void {
  entry.snapshot = snapshot;
  for (const listener of entry.listeners) listener();
}

function write(entry: Entry, view: GamePlanView | null, answers = entry.snapshot.answers + 1): void {
  entry.version += 1;
  publish(entry, { view, settled: true, answers });
}

/** Gives up early when the plan is wanted afresh, because then the next read answers. */
async function fetchPatiently(projectId: string, entry: Entry): Promise<GamePlanView | null> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new Error('Reading the plan took too long')), READ_LIMIT_MS);
  try {
    for (let tries = 0; ; tries += 1) {
      try {
        return await fetchGamePlan(projectId, limit.signal);
      } catch (error) {
        const wait = RETRY_AFTER_MS[tries];
        if (wait === undefined || limit.signal.aborted || entry.again || entry.readers === 0) throw error;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

async function read(projectId: string, entry: Entry): Promise<void> {
  if (entry.inflight) {
    entry.again = true;
    return await entry.inflight;
  }
  const request = (async () => {
    do {
      // Every surface asks in the same tick when a turn starts or ends: one read answers them all.
      await Promise.resolve();
      entry.again = false;
      const startedAt = entry.version;
      try {
        const view = await fetchPatiently(projectId, entry);
        // Asked again meanwhile: this answer may be from before a turn ended, so it does not count as one after it.
        if (entry.version === startedAt) write(entry, view, entry.snapshot.answers + (entry.again ? 0 : 1));
      } catch (error) {
        // What was last known stays: this is for the user to read, and the daemon decides.
        console.warn('Failed to read the plan', error);
        // Asked again meanwhile, the next read answers.
        if (!entry.again) publish(entry, { ...entry.snapshot, settled: true, answers: entry.snapshot.answers + 1 });
      }
    } while (entry.again && entry.readers > 0);
  })().finally(() => { entry.inflight = null; });
  entry.inflight = request;
  return await request;
}

function subscribe(projectId: string, listener: () => void): () => void {
  const entry = entryFor(projectId);
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0 && entries.get(projectId) === entry) entries.delete(projectId);
  };
}

/** Something outside the hook moved the plan on: an event of the project, or its approval. */
export function refreshGamePlan(projectId: string): void {
  const entry = entries.get(projectId);
  if (entry && entry.readers > 0) void read(projectId, entry);
}

function useSnapshot(projectId: string | null | undefined): GamePlanSnapshot {
  return useSyncExternalStore(
    useCallback((listener: () => void) => (projectId ? subscribe(projectId, listener) : () => {}), [projectId]),
    () => (projectId ? entries.get(projectId)?.snapshot ?? NOTHING_YET : NOTHING_YET),
    () => NOTHING_YET,
  );
}

/** The plan the open project already shows, for a line that only mentions it. Never asks the daemon. */
export function useShownGamePlan(projectId: string | null | undefined): GamePlanView | null {
  return useSnapshot(projectId).view;
}

/**
 * The project's plan as the daemon reports it, and what only the user may do with it.
 * Reads when `enabled` turns on, when a turn starts or ends (`running`), when the surface
 * turns to another `chat`, whose own last turn says nothing about the plan, after the game
 * went back to an earlier version, and on `refreshGamePlan`. The three actions reject with
 * the daemon's `GamePlanRequestError`.
 */
export function useGamePlan(projectId: string | null | undefined, { enabled, running, chat: shown = null }: { enabled: boolean; running: boolean; chat?: string | null }) {
  const { view, settled, answers } = useSnapshot(projectId);
  const chat = enabled ? shown : null;

  // A turn that started or ended moved the plan on. Until the next answer `view` is from before it:
  // good enough to read, too old to offer something from.
  const [turn, setTurn] = useState({ projectId, running, chat, answers: -1 });
  if (turn.projectId !== projectId || turn.running !== running || turn.chat !== chat) {
    setTurn({ projectId, running, chat, answers: turn.projectId === projectId ? answers : -1 });
  }
  const behind = turn.answers === answers;

  useEffect(() => {
    if (!enabled || !projectId) return undefined;
    const entry = entryFor(projectId);
    entry.readers += 1;
    const onRestored = (event: Event) => {
      if ((event as CustomEvent<{ projectId?: string }>).detail?.projectId === projectId) refreshGamePlan(projectId);
    };
    window.addEventListener(CHECKPOINT_RESTORED, onRestored);
    return () => {
      entry.readers -= 1;
      window.removeEventListener(CHECKPOINT_RESTORED, onRestored);
    };
  }, [enabled, projectId]);

  useEffect(() => {
    if (enabled && projectId) refreshGamePlan(projectId);
  }, [enabled, projectId, running, chat]);

  const refresh = useCallback(() => { if (projectId) refreshGamePlan(projectId); }, [projectId]);

  const change = useCallback(async (request: (id: string) => Promise<GamePlanView>): Promise<GamePlanView> => {
    if (!projectId) throw new Error('No project to change the plan of');
    try {
      const view = await request(projectId);
      const entry = entries.get(projectId);
      if (entry) write(entry, view);
      return view;
    } catch (error) {
      // The plan moved on under the button: show it as it is now.
      if (error instanceof GamePlanRequestError && (error.status === 404 || error.status === 409)) refreshGamePlan(projectId);
      throw error;
    }
  }, [projectId]);

  const decide = useCallback((changeId: string, decision: DecideGamePlanChangeRequest['decision']) => {
    // A yes is to the change as the page shows it.
    const after = view?.changes.find((item) => item.id === changeId)?.after ?? null;
    return change((id) => decideGamePlanChange(id, changeId, decision === 'approve' ? { decision, after } : { decision }));
  }, [change, view]);
  const mark = useCallback((stageId: string, finished: boolean) =>
    change((id) => markGameStage(id, stageId, finished)), [change]);
  const resolveFile = useCallback((resolution: ResolveGamePlanFileRequest['resolution'], hash?: string | null) =>
    change((id) => resolveGamePlanFile(id, resolution, hash)), [change]);

  return { view, settled, behind, refresh, decide, mark, resolveFile };
}

export type GamePlanStore = ReturnType<typeof useGamePlan>;
