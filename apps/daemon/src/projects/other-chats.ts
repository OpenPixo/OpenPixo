/**
 * What the other chats of a game have done to it, for the agent of a turn (`renderOtherChatsTurnNote`).
 * All chats work in one folder, and until 2027-01-02 an agent knew nothing of what another had changed
 * since it last looked. It goes by what the runs reported.
 */
import { realpathSync } from 'node:fs';
import type Database from 'better-sqlite3';
import { NEXT_STAGE_KICKOFF_OPENINGS, type ChatRunStatus, type OtherChatWork } from '@openpixo/contracts';
import { getConversation, getProject, userRequestBeforeAssistantMessage } from '../db.js';
import { ownWords } from '../game/own-words.js';
import { resolveProjectDir } from '../projects.js';
import { isPlanFilePath } from './plan-file-names.js';
import { projectRelativeWritePath, reportedRunFileWrites, writePathKey, type RunSteps } from './run-file-writes.js';

const REQUEST_MAX_CHARS = 240;
/** A chat can lie untouched for weeks. The latest turns of the others say enough, and the folder the rest. */
const TURNS_MAX = 5;
/** Working files of OpenPixo itself. */
const OWN_FILE = /(?:^|\/)\.pixo/u;

/** What this reads of a run. */
export interface OtherChatRun {
  id: string;
  projectId?: string | null;
  conversationId?: string | null;
  assistantMessageId?: string | null;
  status: ChatRunStatus;
  createdAt: number;
  updatedAt?: number;
  terminalAt?: number | null;
  readOnlyTurn?: boolean;
  waitsForTurn?: boolean;
  sideEffectLedger?: { writtenFilePaths?: Iterable<string>; steps?: Pick<RunSteps, 'edits'> } | null;
}

export interface OtherChatsDeps {
  db: Database.Database;
  projectsRoot: string;
  runs: { list: (filter: { projectId: string }) => unknown[]; isTerminal: (status: ChatRunStatus) => boolean };
}

/** What the user asked the run for. Of a message the app wrote to have a stage built or looked at, all but its opening: the stage says more than the words the user added. */
function requestOf(db: Database.Database, { conversationId, assistantMessageId }: OtherChatRun): string {
  const asked = conversationId && assistantMessageId ? userRequestBeforeAssistantMessage(db, conversationId, assistantMessageId) : null;
  if (!asked) return '';
  const opening = NEXT_STAGE_KICKOFF_OPENINGS.find(words => asked.startsWith(words));
  const text = (opening ? asked.slice(opening.length) : ownWords(asked)).replace(/\s+/gu, ' ').trim();
  return text.length > REQUEST_MAX_CHARS ? `${text.slice(0, REQUEST_MAX_CHARS).trimEnd()}…` : text;
}

/** The game's folder as given and as resolved, since a tool may report either. None for a folder that cannot be reached: no turn fails over this. */
function foldersOf({ db, projectsRoot }: OtherChatsDeps, projectId: string): string[] {
  const folders: string[] = [];
  try {
    folders.push(resolveProjectDir(projectsRoot, projectId, getProject(db, projectId)?.metadata));
    folders.push(realpathSync.native(folders[0]!));
  } catch { /* What is known so far has to do. */ }
  return [...new Set(folders)];
}

/** What a run wrote in the game's folder, with the patches over several files and the edits of its helpers, as its checkpoint counts them. */
function filesOf(run: OtherChatRun, folders: readonly string[]): string[] {
  const files = new Map<string, string>();
  for (const raw of [...reportedRunFileWrites(run), ...[...run.sideEffectLedger?.steps?.edits.values() ?? []].flat()]) {
    const relative = projectRelativeWritePath(folders, raw);
    if (relative && !isPlanFilePath(relative) && !OWN_FILE.test(relative)) files.set(writePathKey(relative), relative);
  }
  return [...files.values()];
}

/**
 * The turns of other chats that changed the game after this chat last had one, or in a new chat while
 * this one waited, the latest at the end. And the one that is changing it now, which only a turn that
 * changes nothing itself can be beside.
 */
export function otherChatsWork(deps: OtherChatsDeps, run: OtherChatRun): OtherChatWork[] {
  const { projectId, conversationId } = run;
  if (!projectId) return [];
  const ended = (other: OtherChatRun) => deps.runs.isTerminal(other.status);
  const endOf = (other: OtherChatRun) => (ended(other) ? other.terminalAt ?? other.updatedAt ?? other.createdAt : Infinity);
  const rest = (deps.runs.list({ projectId }) as OtherChatRun[]).filter(other => other.id !== run.id);
  const own = (other: OtherChatRun) => Boolean(conversationId) && other.conversationId === conversationId;
  const before = rest.filter(other => own(other) && ended(other)).map(endOf);
  const since = before.length ? Math.max(...before) : run.createdAt;
  const others = rest.filter(other => !own(other) && !other.readOnlyTurn && !other.waitsForTurn && endOf(other) > since);
  if (!others.length) return [];
  const folders = foldersOf(deps, projectId);
  return others.sort((a, b) => endOf(a) - endOf(b)).map(other => ({
    title: (other.conversationId ? getConversation(deps.db, other.conversationId)?.title?.trim() : '') || null,
    request: requestOf(deps.db, other),
    files: filesOf(other, folders),
    ...(ended(other) ? {} : { underWay: true as const }),
  })).filter(({ files, underWay }) => underWay || files.length > 0).slice(-TURNS_MAX);
}
