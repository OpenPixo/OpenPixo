/**
 * The chats of one game take turns (2027-01-02). All of them change one folder, and two agents that
 * do so at once get in each other's way. Until then the app said so and left the choice to the user.
 *
 * A turn is accepted at once and waits here until every turn asked for before it in another chat is
 * over, with its undo point recorded. It needs no page for that: its chat can be closed. A turn that
 * changes no file (Plan mode, `/compact`) waits for nobody, and nobody waits for it.
 */
import type Database from 'better-sqlite3';
import { gamePlanIsPending, type ChatRunAhead, type ChatRunStatus } from '@openpixo/contracts';
import { getConversation, getProject } from '../db.js';
import { resolveTurnPolicy } from '../runtimes/turn-policy.js';

/** How long the place of a turn is kept that the user stopped to send another message: that one is on its way. */
const FOLLOW_MS = 10_000;

export interface TurnRun {
  id: string;
  projectId?: string | null;
  conversationId?: string | null;
  assistantMessageId?: string | null;
  status: ChatRunStatus;
  cancelRequested?: boolean;
  cancelOrigin?: string | null | undefined;
  /** It is accepted, and another chat goes first. */
  waitsForTurn?: boolean;
  /** When its turn came. Absent while it waits, and for one that did not have to. */
  turnBeganAt?: number;
  lastAgentActivityAt?: number;
}

/** What the request for a turn says about it. */
export interface TurnRequest {
  sessionMode?: unknown;
  purpose?: unknown;
}

interface Place {
  run: TurnRun;
  over: Promise<void>;
  leave: () => void;
  /** The message the user stopped this turn for has come. */
  follow: () => void;
  followed: Promise<void>;
}

function signal(): [Promise<void>, () => void] {
  let give!: () => void;
  const given = new Promise<void>((resolve) => { give = resolve; });
  return [given, give];
}

const sameChat = (a: TurnRun, b: TurnRun): boolean => Boolean(a.conversationId) && a.conversationId === b.conversationId;
/** Stopped with "Stop and send". */
const madeWay = ({ run }: Place): boolean => run.cancelOrigin === 'queued_send';

export class ChatTurns {
  private readonly lines = new Map<string, Place[]>();

  constructor(private readonly deps: {
    db: Database.Database;
    runs: { wait: (run: TurnRun) => Promise<unknown>; isTerminal: (status: ChatRunStatus) => boolean };
  }, private readonly followMs = FOLLOW_MS) {}

  /** Runs `starter` when it is this run's turn, and lets the next one go when it settles. */
  async take(run: TurnRun, asked: TurnRequest, starter: () => Promise<unknown>): Promise<unknown> {
    if (!this.changesGame(run, asked)) return starter();
    const place = this.join(run);
    let waited = false;
    try {
      for (let ahead = this.ahead(run); ahead.length && !this.ended(run); ahead = this.ahead(run)) {
        waited = run.waitsForTurn = true;
        await Promise.race([...ahead.map(({ over }) => over), this.deps.runs.wait(run)]);
      }
      run.waitsForTurn = false;
      // One that was stopped meanwhile never has its turn.
      if (waited && !this.ended(run)) this.begin(run);
      return await starter();
    } finally {
      void this.release(place);
    }
  }

  /** The turn that has to end before this one begins, the last of them when there are several. `asked`: of a run that is not in line yet. */
  waitsFor(run: TurnRun, asked?: TurnRequest): ChatRunAhead | null {
    if (this.ended(run) || (!this.placeOf(run) && !(asked && this.changesGame(run, asked)))) return null;
    const last = this.ahead(run).at(-1)?.run;
    if (!last) return null;
    const title = last.conversationId ? getConversation(this.deps.db, last.conversationId)?.title?.trim() : '';
    return { runId: last.id, conversationId: last.conversationId ?? null, title: title || null };
  }

  /** The clocks of the turn count from here, and so does its reply: what the others changed while it waited is not its work. */
  private begin(run: TurnRun): void {
    run.turnBeganAt = run.lastAgentActivityAt = Date.now();
    if (!run.assistantMessageId) return;
    this.deps.db.prepare('UPDATE messages SET started_at = ? WHERE id = ? AND run_id = ?').run(run.turnBeganAt, run.assistantMessageId, run.id);
  }

  private changesGame({ projectId, conversationId }: TurnRun, { sessionMode, purpose }: TurnRequest): boolean {
    // A run without a project shares no folder with anyone.
    if (!projectId || purpose === 'compact') return false;
    return !resolveTurnPolicy({
      gamePlanPending: gamePlanIsPending(getProject(this.deps.db, projectId)?.metadata),
      requestedMode: sessionMode,
      conversationMode: conversationId ? getConversation(this.deps.db, conversationId)?.sessionMode : null,
      purpose,
    }).readOnly;
  }

  private ended({ status, cancelRequested }: TurnRun): boolean {
    return cancelRequested === true || this.deps.runs.isTerminal(status);
  }

  private line({ projectId }: TurnRun): Place[] { return this.lines.get(projectId ?? '') ?? []; }

  private placeOf(run: TurnRun): Place | undefined { return this.line(run).find((place) => place.run === run); }

  /** The page sends the next message of a chat when its turn is over, so a chat never waits for itself. */
  private ahead(run: TurnRun): Place[] {
    const line = this.line(run), at = line.findIndex((place) => place.run === run);
    return (at < 0 ? line : line.slice(0, at)).filter((place) => !sameChat(place.run, run));
  }

  private join(run: TurnRun): Place {
    const [over, leave] = signal(), [followed, follow] = signal();
    const place: Place = { run, over, leave, followed, follow };
    const line = this.line(run);
    const stopped = line.findIndex((other) => madeWay(other) && sameChat(other.run, run));
    line.splice(stopped < 0 ? line.length : stopped + 1, 0, place);
    line[stopped]?.follow();
    this.lines.set(run.projectId!, line);
    return place;
  }

  private async release(place: Place): Promise<void> {
    const line = this.line(place.run);
    if (madeWay(place) && line.at(-1) !== place) {
      let clock: NodeJS.Timeout | undefined;
      await Promise.race([place.followed, new Promise<void>((resolve) => { clock = setTimeout(resolve, this.followMs); clock.unref(); })]);
      clearTimeout(clock);
    }
    line.splice(line.indexOf(place), 1);
    if (!line.length) this.lines.delete(place.run.projectId!);
    place.leave();
  }
}
