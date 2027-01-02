/**
 * How a run ended.
 *
 * One shape for the run's record in the daemon, the `end` frame of its event stream,
 * `GET /api/runs/:id` and the browser. The daemon writes the facts with
 * `runOutcomeFacts`; a reader takes them back with `readRunOutcome`.
 *
 * To add a fact about an ending, add it to `RunOutcomeFacts`. `FACTS` then stops
 * compiling until it says how to read it, and it is in every place above.
 */
import type { DeliverableSyntaxRepairState, DeliverableSyntaxValidationEvidence } from './deliverable-syntax.js';
import type { ChatRunStatus, RunFailureAction, RunFailureCategory, RunFailureDetail } from './chat.js';
import type { RunMediaTaskFailure } from './media.js';
import { isTurnCutShortReason, type TurnCutShortReason, type UserAsk } from './run-completeness.js';

export type RunEndStatus = Extract<ChatRunStatus, 'succeeded' | 'failed' | 'canceled'>;

export interface RunOutcomeFacts {
  /** The instant the run ended. It never changes afterwards. */
  terminalAt?: number | null;
  /**
   * A failed run can go on from the agent's own CLI session (a dropped connection or a
   * stall), so the chat offers Continue. The next message in the conversation resumes it.
   */
  resumable?: boolean;
  /**
   * A `succeeded` run stopped with declared work open: a task its last TodoWrite left
   * unfinished, a reply cut off at a limit, or a generation the host saw fail. Status
   * surfaces must not call such a run completed.
   */
  endedWithUnfinishedWork?: boolean;
  /**
   * A `succeeded` run stopped at its output or step limit. `endedWithUnfinishedWork` is
   * then true too. Sending "continue" resumes the session.
   */
  cutShort?: TurnCutShortReason | null;
  /** A `succeeded` run handed the turn back: it asked a question, or art spending waits for approval. */
  askedUser?: UserAsk | null;
  /**
   * Media generations of this run that the daemon itself saw fail. Never read out of what
   * the agent wrote, so the chat can show the real failure under a cheerful reply.
   */
  mediaTaskFailures?: RunMediaTaskFailure[];
  /** Coarse failure family, finer than the error code: one code covers a short 429 and a spent quota. */
  failureCategory?: RunFailureCategory | null;
  /** The cause within the family. The chat maps it to a named failure and its fix. */
  failureDetail?: RunFailureDetail | null;
  /** What the user should do about the failure. */
  failureAction?: RunFailureAction | null;
  /**
   * Whether running again can help. Written independently of `failureAction`. Absent means
   * "no verdict", never `false`: an unclassified failure must keep its Retry button.
   */
  retryable?: boolean | null;
  /** How many artifact files the run created or changed. */
  artifactCount?: number;
  /**
   * Those files, relative to the project. Edits to existing files count; reference inputs
   * the run left alone do not.
   */
  artifactPaths?: string[];
  /**
   * Another run worked in the same folder at the same time, or while this one waited for its turn. `artifactPaths` then lists only
   * the files this run reported writing, and a file that is merely new since the turn began
   * is not this run's.
   */
  concurrentRun?: boolean;
  /** State of the bounded loop that asks the agent to repair a page that does not parse. */
  deliverableSyntaxRepair?: DeliverableSyntaxRepairState;
  /** The latest parse check of the page the run delivers. */
  deliverableSyntaxValidation?: DeliverableSyntaxValidationEvidence;
}

export interface RunOutcome extends RunOutcomeFacts {
  /**
   * Missing when the source does not say how the run ended: it still runs, or an older
   * daemon left the status out of the frame.
   */
  status?: RunEndStatus;
  exitCode: number | null;
  signal: string | null;
}

interface FactRule<Value> {
  /** The value, or undefined when the source does not state it. */
  read: (value: unknown) => Exclude<Value, null | undefined> | undefined;
  /** What the daemon writes for a fact it has nothing to say about. Without it the key is left out. */
  unset?: Value;
}

const FACTS = {
  terminalAt: { read: finiteNumber, unset: null },
  resumable: { read: boolean, unset: false },
  endedWithUnfinishedWork: { read: boolean, unset: false },
  cutShort: { read: (value) => (isTurnCutShortReason(value) ? value : undefined), unset: null },
  askedUser: { read: (value) => (value === 'question' || value === 'art_approval' ? value : undefined), unset: null },
  mediaTaskFailures: { read: (value) => (Array.isArray(value) && value.length > 0 ? value as RunMediaTaskFailure[] : undefined) },
  failureCategory: { read: (value) => text(value) as RunFailureCategory | undefined, unset: null },
  failureDetail: { read: (value) => text(value) as RunFailureDetail | undefined, unset: null },
  failureAction: { read: (value) => text(value) as RunFailureAction | undefined, unset: null },
  retryable: { read: boolean, unset: null },
  artifactCount: { read: (value) => (Number(value) >= 0 ? finiteNumber(value) : undefined) },
  artifactPaths: { read: (value) => (Array.isArray(value) ? [...new Set(value.filter((path): path is string => Boolean(text(path)?.trim())))] : undefined) },
  concurrentRun: { read: (value) => (value === true ? true : undefined) },
  deliverableSyntaxRepair: { read: (value) => object(value) as DeliverableSyntaxRepairState | undefined },
  deliverableSyntaxValidation: { read: (value) => object(value) as DeliverableSyntaxValidationEvidence | undefined },
} satisfies { [Fact in keyof RunOutcomeFacts]-?: FactRule<RunOutcomeFacts[Fact]> };

const RULES = Object.entries(FACTS) as [string, FactRule<unknown>][];

/** Every fact is there: its `unset` value, or undefined where the daemon would write nothing. */
type ClearedFacts = {
  [Fact in keyof typeof FACTS]: Required<RunOutcomeFacts>[Fact] | ((typeof FACTS)[Fact] extends { unset: unknown } ? never : undefined);
};

/** The facts of a run's record as the daemon stores and sends them. */
export function runOutcomeFacts(record: object): RunOutcomeFacts {
  return collectFacts(record, (rule) => rule.unset);
}

/** A run that has not ended: every fact unset, so a restarted run inherits none of them. */
export function clearedRunOutcome(): ClearedFacts & Pick<RunOutcome, 'exitCode' | 'signal'> {
  const facts = Object.fromEntries(RULES.map(([fact, rule]) => [fact, rule.unset])) as ClearedFacts;
  return { ...facts, exitCode: null, signal: null };
}

/**
 * How the run ended, from an `end` frame or a run status. A fact the source leaves out, or
 * sends as null, stays out: an older daemon that says nothing has given no verdict.
 */
export function readRunOutcome(source: object): RunOutcome {
  const { status, code, exitCode, signal } = source as Record<string, unknown>;
  return {
    ...(isRunEndStatus(status) ? { status } : {}),
    exitCode: finiteNumber(code) ?? finiteNumber(exitCode) ?? null,
    signal: text(signal) ?? null,
    ...collectFacts(source, () => undefined),
  };
}

export function isRunEndStatus(value: unknown): value is RunEndStatus {
  return value === 'succeeded' || value === 'failed' || value === 'canceled';
}

function collectFacts(source: object, fallback: (rule: FactRule<unknown>) => unknown): RunOutcomeFacts {
  const facts: Record<string, unknown> = {};
  for (const [fact, rule] of RULES) {
    const value = rule.read((source as Record<string, unknown>)[fact]) ?? fallback(rule);
    if (value !== undefined) facts[fact] = value;
  }
  return facts as RunOutcomeFacts;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function boolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function object(value: unknown): object | undefined {
  return value !== null && typeof value === 'object' ? value : undefined;
}
