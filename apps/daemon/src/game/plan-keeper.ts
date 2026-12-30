/**
 * Keeps an approved plan true: the file in the game's folder, the daemon's record of it, and
 * what each turn is told. Rules: docs/game-planning.md, "The plan file".
 *
 * The agent edits the file; this reads it back when the run ends. Only the user's own routes
 * call `decide`, `mark` and `resolveFile`. Work on one project is done one at a time.
 */
import { realpath } from 'node:fs/promises';
import type Database from 'better-sqlite3';
import {
  GAME_PLAN_FILE, GAME_STAGE_MAX, gameEngineHasPlaytest, gamePlanFileNotes, gamePlanInForce, gameStageScreens, parseFormAnswersHeader, readGamePlanFile, renderGamePlanFile, renderGamePlanProgressNote, renderGamePlanText, sameGamePlanText,
  type EditGamePlanRequest, type GameEngineId, type GamePlanChange, type GamePlanChangedSsePayload, type GamePlanChangeRequest, type GamePlanDocument, type GamePlanFileProblem,
  type GamePlanFileState, type GamePlanView, type GameStageMissing, type Project, type ProjectMetadata,
} from '@openpixo/contracts';
import { finalizeMessageAgentEvents, getAgentSessionRecord, getProject, updateProject } from '../db.js';
import { isPlanFilePath } from '../projects/plan-file-names.js';
import { projectRelativeWritePath, reportedRunFileWrites } from '../projects/run-file-writes.js';
import { ensureProject, resolveProjectDir } from '../projects.js';
import { detectEngineProfile } from './engine-detect.js';
import { copyGameMoments, forgetGameMoments } from './moments-store.js';
import { copyOpenGameFaults, forgetOpenGameFaults } from './open-faults-store.js';
import { folderHoldsExistingWork } from './plan.js';
import {
  applyPlanEdit, approvedStages, approvePlanChange, changeWork, currentStageId, marksFromReplies, markPlanStage, newPlanRecord, planEdit, planView, restorePlanRecord,
  readyWithNote, settlePlanRun, stageToLookAt, takeBackPlanChange, toldChanges, withNotes, withoutUnreadable, type GamePlanRecord, type OpenPlanRun,
} from './plan-record.js';
import { GamePlanStore, planFileHash, readPlanFile, writePlanFile, type PlanFile } from './plan-store.js';
import { screenSizedPictures } from './screen-pictures.js';
import { firstScreenReview, gameScreenStates, gameVerifyArtifactDir, picturesComparedBy, stageReplayPassed } from './verify-store.js';

const REQUEST_MAX_CHARS = 400;
/** The newest changes the file lists for the agent. The page has them all. */
const FILE_CHANGES_MAX = 40;
/** The longest the end of a run waits to hear what changed in the game's folder. Whoever asks for the plan waits with it. */
const CHANGED_WAIT_MS = 10_000;
/** Notes, and pictures that show how the game should look. No game loads them, so what was played is still the same game. Text in any other folder can be the game's own. */
const NOTES = /^(?!(?:cmakelists|requirements[^/]*)\.txt$)(?:(?:docs?|notes?|design|art|concepts?|references?)\/(?:.+\/)?)?[^/]+\.(?:md|markdown|txt)$/iu;
const LOOKS = /^(?:concepts?|references?|art\/references?)\/.+\.(?:png|jpe?g|webp|gif)$/iu;
const isBesideGame = (name: string) => NOTES.test(name) || LOOKS.test(name);

/** The pictures its screens are matched with. */
const pictures = (document: GamePlanDocument) => document.stages.flatMap(stage => gameStageScreens(stage)).map(screen => screen.target);

/** What the user said, as the app quotes it. The one answer to a single question needs neither the question nor the option's own name. */
function ownWords(content: string): string {
  const answers = parseFormAnswersHeader(content)?.body.trim();
  if (answers === undefined) return content.trim();
  const readable = answers.replace(/\s*\[value: [^\]\n]*\]/gu, ''), rows = readable.match(/^- [^:\n]+: /gmu) ?? [];
  return rows.length === 1 && readable.startsWith(rows[0]!) ? readable.slice(rows[0]!.length).trim() : readable;
}

/** A refusal the user or the agent can read. */
export class GamePlanError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly missing?: GameStageMissing) { super(message); }
}

export interface PlanRun {
  id: string;
  projectId?: string | null;
  conversationId?: string | null;
  assistantMessageId?: string | null;
  status: string;
  terminalAt?: number | null;
  sideEffectLedger?: { writtenFilePaths?: Iterable<string> } | null;
}

/** A run as it ended. A resume starts the same `PlanRun` afresh while this still waits. */
interface EndedRun {
  status: string;
  terminalAt: number | null;
  /** The paths its tools reported writing. */
  writes: string[];
  /** The paths that did change, relative to the game's folder; null when nobody compared it. */
  changed: Promise<readonly string[] | null>;
}

/** What `work` answers, or null when it fails or takes too long. */
function within<T>(work: Promise<T | null>, ms: number): Promise<T | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref();
    void work.catch(() => null).then(value => { clearTimeout(timer); resolve(value); });
  });
}

export interface GamePlanKeeperDeps {
  db: Database.Database;
  projectsRoot: string;
  artifactsRoot: string;
  isRunActive: (runId: string) => boolean;
  /** Tells open pages to read the plan again. */
  onChange?: (event: GamePlanChangedSsePayload) => void;
  now?: () => number;
}

export interface PlanTurnInput {
  projectId: string;
  run: Pick<PlanRun, 'id' | 'conversationId' | 'assistantMessageId'>;
  agentId: string;
  /** The turn cannot change files. */
  readOnly: boolean;
  /** A read-only turn that has the planning tool. */
  planTool: boolean;
  /** A `/compact` summary or a provider without tools: it is told about the plan and changes nothing. */
  passive: boolean;
  /** The turn works by the lean rules (`lean-prompt.ts`). */
  lean?: boolean;
}

export interface PlanTurnFacts {
  /** For the cached part of the prompt; the same for the whole conversation. */
  approvedPlan: string;
  /** The plan as it stands. */
  planNow: string;
  /** For this turn only. */
  note: string;
  /** The turn works on the game's stages. One that cannot write, or beside another chat that builds, is given no work. */
  builds: boolean;
}

export class GamePlanKeeper {
  private readonly tails = new Map<string, Promise<unknown>>();
  /** Runs that are over and not settled yet, so whoever asks first knows what they reported. */
  private readonly ended = new Map<string, EndedRun>();
  /** Games that are being deleted. */
  private readonly leaving = new Set<string>();
  private readonly store: GamePlanStore;

  constructor(private readonly deps: GamePlanKeeperDeps) { this.store = new GamePlanStore(deps.db); }

  private now(): number { return this.deps.now?.() ?? Date.now(); }

  private inOrder<T>(projectId: string, work: () => Promise<T>): Promise<T> {
    const result = (this.tails.get(projectId) ?? Promise.resolve()).then(work, work);
    const tail = result.catch(() => {}).finally(() => { if (this.tails.get(projectId) === tail) this.tails.delete(projectId); });
    this.tails.set(projectId, tail);
    return result;
  }

  private project(projectId: string): Project | null {
    return getProject(this.deps.db, projectId) as Project | null;
  }

  /** The record, or a first one for a game approved before there was any. Null when its plan has no numbered stages. */
  private load(projectId: string): { project: Project; folder: string; record: GamePlanRecord; stored: boolean } | null {
    const project = this.project(projectId);
    if (project?.metadata?.gamePlan?.status !== 'approved') return null;
    const folder = resolveProjectDir(this.deps.projectsRoot, projectId, project.metadata) as string;
    const stored = this.store.read(projectId);
    if (stored) return { project, folder, record: stored, stored: true };
    const record = newPlanRecord(project.metadata.gamePlan.approvedPlan);
    if (!record) return null;
    record.marks = marksFromReplies(record.document, this.replies(projectId, this.now()));
    if (Object.keys(record.marks).length) record.fromChats = true;
    return { project, folder, record, stored: false };
  }

  /** `load`, after a run that is over (or that a crash or a restart lost) is settled: its edit is still in the file. */
  private async loadSettled(projectId: string, runId?: string) {
    const loaded = this.load(projectId);
    if (!loaded) return null;
    const over = loaded.record.runs.filter(run => run.runId !== runId && !this.deps.isRunActive(run.runId));
    for (const lost of over) {
      loaded.record = await this.settle(loaded.project, loaded.folder, loaded.record, lost, this.ended.get(lost.runId) ?? null);
      this.ended.delete(lost.runId);
    }
    return { ...loaded, settled: over.length > 0 };
  }

  /** The successful replies that ended by `until`, oldest first. */
  private replies(projectId: string, until: number): string[] {
    const rows = this.deps.db.prepare(`SELECT m.content FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.project_id = ? AND m.role = 'assistant' AND m.run_status = 'succeeded' AND COALESCE(m.ended_at, m.created_at) <= ?
        AND m.id NOT IN (SELECT message_id FROM conversation_compactions) ORDER BY m.rowid`).all(projectId, until) as Array<{ content: string }>;
    return rows.map(row => row.content);
  }

  /** Deleted while its plan was worked on. A new game can have its id by now. */
  private gone(project: Project): boolean { return this.project(project.id)?.createdAt !== project.createdAt; }

  private save(projectId: string, record: GamePlanRecord, at = this.now()): void {
    const project = this.project(projectId), plan = project?.metadata?.gamePlan;
    // Deleted while the end of its run was read.
    if (!project) return;
    this.store.write(projectId, record, at);
    // The number of stages the user approved, which older readers take from the project.
    const stageCount = approvedStages(record).length;
    if (plan && plan.stageCount !== stageCount) updateProject(this.deps.db, projectId, { metadata: { ...project.metadata!, gamePlan: { ...plan, stageCount } } });
    this.deps.onChange?.({ type: 'game-plan-changed', projectId, at });
  }

  private parse(record: GamePlanRecord, text: string | null, problem: GamePlanFileProblem | null = null): { document: GamePlanDocument; problem: null } | { document: null; problem: GamePlanFileProblem | null } {
    if (text === null) return { document: null, problem };
    let next = record.nextStage;
    return readGamePlanFile(text, record.document, () => `s${next++}`);
  }

  /** What the file says. Null when there is none, or only the app's own older copy that could not be replaced: the user has decided since. */
  private read(record: GamePlanRecord, file: PlanFile | null) {
    if (!file || (record.fileBehind && file.hash === record.file?.hash)) return null;
    return this.parse(record, file.text, file.text === null ? file.problem : null);
  }

  private stateOf(record: GamePlanRecord, file: PlanFile | null): GamePlanFileState {
    if (!file) return { status: 'missing', problem: null, changes: [], hash: null };
    const { hash } = file;
    if (hash === record.file?.hash) return { status: 'same', problem: null, changes: [], hash };
    const read = this.read(record, file)!;
    if (!read.document) return { status: 'unreadable', problem: read.problem, changes: [], hash, ...(record.unreadable?.hash === hash ? { byAgent: true } : {}) };
    const changes = planEdit(record, read.document).differences;
    return { status: changes.length ? 'changed' : 'same', problem: null, changes, hash };
  }

  /** The file holds an edit that is not part of the plan, or one that cannot be read: writing now would lose it. */
  private undecided(record: GamePlanRecord, file: PlanFile | null): boolean {
    return ['changed', 'unreadable'].includes(this.stateOf(record, file).status);
  }

  /** `undecided`, and no agent's own edit that waits to be repaired. */
  private editedOutside(record: GamePlanRecord, file: PlanFile | null): boolean {
    return this.undecided(record, file) && file?.hash !== record.unreadable?.hash;
  }

  /**
   * Writes the file when it does not say what the record says. `taken` is a file whose text is part
   * of the record now. One the app neither wrote nor took in is kept beside it. A game pointed at
   * another folder that already holds a game of its own does not get this plan written into it.
   */
  private async writeFile(project: Project, folder: string, record: GamePlanRecord, taken: PlanFile | null): Promise<GamePlanRecord> {
    const view = planView(record, { file: this.stateOf(record, null), checkedByUser: false });
    const text = renderGamePlanFile(record.document, gamePlanFileNotes({ ...view, changes: view.changes.slice(0, FILE_CHANGES_MAX) }));
    const hash = planFileHash(text);
    const existing = await readPlanFile(folder);
    if (existing?.hash !== hash) {
      if (!existing && record.file && record.file.folder !== folder && await folderHoldsExistingWork(folder, { ownPlan: true })) return record;
      // The folder of a deleted game must not come back.
      if (this.leaving.has(project.id) || this.gone(project)) return record;
      await ensureProject(this.deps.projectsRoot, project.id, project.metadata);
      await writePlanFile(folder, text, { keepOld: record.file?.folder !== folder && ![taken?.hash, record.file?.hash].includes(existing?.hash) });
    }
    const { fileBehind: _behind, ...rest } = record;
    return { ...rest, file: { hash, folder } };
  }

  /** The record is right even when the file cannot be written: a later turn writes it. */
  private async tryWriteFile(project: Project, folder: string, record: GamePlanRecord, taken: PlanFile | null = null): Promise<GamePlanRecord> {
    try { return await this.writeFile(project, folder, record, taken); } catch (error) {
      console.warn('[game-plan] could not write the plan file', { projectId: project.id, error });
      return { ...record, ...(taken ? { file: { hash: taken.hash, folder } } : {}), fileBehind: true };
    }
  }

  /** An engine stored while the folder was still empty says nothing about the game in it now. */
  private engine(metadata: ProjectMetadata | null | undefined, folder: string): GameEngineId {
    const stored = metadata?.engineProfile?.engine;
    return stored && stored !== 'unknown' ? stored : detectEngineProfile(folder).engine;
  }

  private async checkedByUser(metadata: ProjectMetadata | null | undefined, folder: string): Promise<boolean> {
    const engine = this.engine(metadata, folder);
    // Until there is a game in the folder, nobody knows what plays it: the first turn may only ask, or paint.
    return engine === 'unknown' ? folderHoldsExistingWork(folder, { ownPlan: true, texts: true }) : !gameEngineHasPlaytest(engine);
  }

  /** The record with a note on how a stage came out that the user wrote into the file themself. Such a note is no edit of the plan, so nobody asks about it. */
  private withHandNotes(record: GamePlanRecord, file: PlanFile | null): GamePlanRecord {
    // While a turn works, what it writes is read when it ends.
    if (record.runs.length || !file || file.hash === record.file?.hash || this.undecided(record, file)) return record;
    const read = this.read(record, file);
    return read?.document ? readyWithNote(applyPlanEdit(record, read.document, { at: this.now(), runId: null, request: null })) : record;
  }

  private async viewOf(project: Project, folder: string, record: GamePlanRecord): Promise<GamePlanView> {
    const file = await readPlanFile(folder), current = this.withHandNotes(record, file);
    return planView(current, { file: this.stateOf(record, file), checkedByUser: await this.checkedByUser(project.metadata, folder),
      screens: await this.screensOf(project.id, folder, current) });
  }

  /** How each picture the plan names stood beside the game the last time. */
  private screensOf(projectId: string, folder: string, record: GamePlanRecord): Promise<Awaited<ReturnType<typeof gameScreenStates>>> {
    return gameScreenStates(gameVerifyArtifactDir(this.deps.artifactsRoot, projectId), folder, pictures(record.document));
  }

  /** What the page and the CLI show. Null for a game without an approved plan, or whose plan has no numbered stages. */
  view(projectId: string): Promise<GamePlanView | null> {
    return this.inOrder(projectId, async () => {
      const loaded = await this.loadSettled(projectId);
      return loaded && this.viewOf(loaded.project, loaded.folder, loaded.record);
    });
  }

  /** The plan as it stands, as text, with what the turn at work already wrote into the file. Null for a game whose plan the app does not keep. */
  planNow(projectId: string): Promise<string | null> {
    return this.inOrder(projectId, async () => {
      const loaded = this.load(projectId);
      if (!loaded) return null;
      const { record, folder } = loaded;
      const written = this.read(record, await readPlanFile(folder).catch(() => null))?.document;
      return renderGamePlanText(gamePlanInForce(written ?? record.document, record.changes));
    });
  }

  /** The user just approved the plan. */
  approved(projectId: string): Promise<void> {
    return this.inOrder(projectId, async () => {
      const loaded = this.load(projectId);
      if (!loaded || loaded.stored) return;
      this.save(projectId, await this.tryWriteFile(loaded.project, loaded.folder, loaded.record));
    });
  }

  /** Whether the app keeps this game's plan. Then the file is the app's to take back, and no checkpoint has it. */
  keeps(projectId: string): boolean {
    const plan = this.project(projectId)?.metadata?.gamePlan;
    return plan?.status === 'approved' && (this.store.read(projectId) !== null || newPlanRecord(plan.approvedPlan) !== null);
  }

  /** Call before the folder of a game that is being deleted goes. The answer ends it, also for a delete that failed. */
  leave(projectId: string): () => void {
    this.leaving.add(projectId);
    return () => { this.leaving.delete(projectId); };
  }

  /** Before a run composes its prompt. Safe to call again for a retry of the same run. */
  startTurn(input: PlanTurnInput): Promise<PlanTurnFacts | null> {
    const { projectId, run: { id: runId } } = input;
    const failed = (error: unknown) => console.warn('[game-plan] a turn starts from the record: the plan file could not be read', { projectId, error });
    return this.inOrder(projectId, async () => {
      // An earlier run whose end cannot be read yet stays open and is settled later.
      const loaded = await this.loadSettled(projectId, runId).catch(error => { failed(error); return this.load(projectId); });
      if (!loaded) return null;
      const { project, folder } = loaded;
      let { record } = loaded;
      const others = record.runs.filter(run => run.runId !== runId);
      let open = record.runs.find(run => run.runId === runId);
      let editedOutside = open?.editedOutside ?? false;
      // The user can stop a run while it is being prepared. Its end is over then, and nobody would settle it.
      const active = this.deps.isRunActive(runId);
      if (!open && active) {
        const file = others.length ? undefined : await readPlanFile(folder).catch(failed);
        if (file === undefined) editedOutside = record.fileBehind === true || others.some(run => run.editedOutside);
        else {
          editedOutside = this.editedOutside(record, file);
          if (!editedOutside && !this.undecided(record, file)) {
            // Whatever the agent left broken is right again, or gone.
            const { unreadable: _repaired, ...rest } = record;
            const read = this.read(record, file);
            record = read?.document ? readyWithNote(applyPlanEdit(rest, read.document, { at: this.now(), runId: null, request: null })) : rest;
            record = await this.tryWriteFile(project, folder, record, read && file);
            // The file still has the old text, so what this turn makes of it is no wish of the user's.
            editedOutside = file !== null && !read && record.fileBehind === true;
          }
        }
        if (!input.passive) {
          open = { runId, conversationId: input.run.conversationId ?? null, assistantMessageId: input.run.assistantMessageId ?? null,
            holds: !input.readOnly && !others.some(run => run.holds && this.deps.isRunActive(run.runId)), editedOutside, told: toldChanges(record),
            ...(input.readOnly ? { readOnly: true as const } : {}), ...(input.lean ? { lean: true as const } : {}) };
          record = { ...record, runs: [...record.runs, open], ...(record.undoneEdit ? { undoneEdit: { runId, ...record.undoneEdit } } : {}) };
        }
      }
      if (active) this.save(projectId, record);

      const inForce = gamePlanInForce(record.document, record.changes);
      const conversationId = input.run.conversationId ?? null;
      const resumes = conversationId !== null && getAgentSessionRecord(this.deps.db, conversationId, input.agentId) !== null;
      const snapshot = resumes ? this.store.snapshot(conversationId, input.agentId) : null;
      if (conversationId !== null && !snapshot && active) this.store.saveSnapshot(conversationId, input.agentId, inForce);
      const screens = await this.screensOf(projectId, folder, record);
      return {
        approvedPlan: renderGamePlanText(snapshot ?? inForce),
        planNow: renderGamePlanText(inForce),
        builds: open?.holds === true,
        note: renderGamePlanProgressNote({
          view: planView(record, { file: this.stateOf(record, null), checkedByUser: await this.checkedByUser(project.metadata, folder), screens }),
          loosePictures: screens.size ? [] : await screenSizedPictures(folder),
          document: record.document, snapshot, editedOutside, ...(input.lean ? { lean: true } : {}),
          interrupted: record.interrupted === true,
          anotherChatBuilds: !input.readOnly && !input.passive && open?.holds === false,
          // A folder or a link in its place has no stages either.
          unreadable: editedOutside || !record.unreadable ? null : record.unreadable.problem ?? 'no-stages',
          undoneEdit: record.undoneEdit?.runId === runId ? record.undoneEdit.text : null,
          ...(input.readOnly || input.passive ? { readOnly: input.planTool ? 'tool' as const : 'none' as const } : {}),
        }),
      };
    });
  }

  /** After a run ended, however it ended. `changed`: the paths that changed in the game's folder meanwhile, or null when nobody can say. */
  endRun(run: PlanRun, changed: Promise<readonly string[] | null> = Promise.resolve(null)): Promise<void> {
    const { projectId } = run;
    if (!projectId) return Promise.resolve();
    const ended: EndedRun = { status: run.status, terminalAt: run.terminalAt ?? null, writes: reportedRunFileWrites(run), changed: within(changed, CHANGED_WAIT_MS) };
    this.ended.set(run.id, ended);
    return this.inOrder(projectId, async () => {
      const loaded = await this.loadSettled(projectId, run.id);
      const open = loaded?.record.runs.find(item => item.runId === run.id);
      if (loaded && open) await this.settle(loaded.project, loaded.folder, loaded.record, open, ended);
      // Kept when that failed: the run is settled with it the next time the plan is read.
      if (this.ended.get(run.id) === ended) this.ended.delete(run.id);
    });
  }

  private async settle(project: Project, folder: string, record: GamePlanRecord, open: OpenPlanRun, run: EndedRun | null): Promise<GamePlanRecord> {
    // The last words of a lost run can still be in the pieces they were streamed in.
    if (!run && open.assistantMessageId) finalizeMessageAgentEvents(this.deps.db, open.assistantMessageId);
    const message = open.assistantMessageId
      ? this.deps.db.prepare('SELECT content, run_status AS status, position, ended_at AS endedAt FROM messages WHERE id = ?').get(open.assistantMessageId) as { content: string; status: string | null; position: number; endedAt: number | null } | undefined
      : undefined;
    const succeeded = (run?.status ?? message?.status) === 'succeeded';
    // A lost run ended when it ended, not now: the next message and an undo to a later moment are not its.
    const at = run?.terminalAt ?? message?.endedAt ?? this.now();
    // A tool may report the folder as given or as resolved.
    const folders = [folder, await realpath(folder).catch(() => folder)];
    const reported = run?.writes.flatMap(raw => projectRelativeWritePath(folders, raw) ?? []) ?? null;
    // A shell command reports nothing it writes, so what did change comes first.
    const changed = await run?.changed ?? reported;
    const file = await readPlanFile(folder);
    if (this.editedOutside(record, file) && !this.canHaveEdited(record, open, file, reported)) {
      open = { ...open, editedOutside: true };
      record = { ...record, runs: record.runs.map(item => item.runId === open.runId ? open : item) };
    }
    const read = this.read(record, file);
    let next = settlePlanRun(record, {
      runId: open.runId, succeeded, at,
      file: !file || !read ? { document: null, problem: 'missing' } : read.document ? read : { ...read, hash: file.hash },
      reply: message?.content ?? '',
      request: this.request(open, message?.position, at),
      // A lost run may have built anything.
      wrote: !open.readOnly && (!changed || changed.some(name => !isPlanFilePath(name))),
      changedGame: !open.readOnly && (!changed || changed.some(name => !isPlanFilePath(name) && !isBesideGame(name))),
      unchecked: succeeded ? await this.unchecked(project, folder, open) : [],
      compared: await picturesComparedBy(gameVerifyArtifactDir(this.deps.artifactsRoot, project.id), pictures(read?.document ?? record.document), open.runId),
    });
    // Another turn still works from the file, and an edit made outside waits for the user.
    if (!next.runs.length && !open.editedOutside && !next.unreadable) next = await this.tryWriteFile(project, folder, next, read && file);
    if (!this.gone(project)) this.save(project.id, next, at);
    return next;
  }

  /** Whether an edit found in the file can be this run's. `reported` is null for a run that was lost. */
  private canHaveEdited(record: GamePlanRecord, open: OpenPlanRun, file: PlanFile | null, reported: readonly string[] | null): boolean {
    const alone = record.runs.length === 1;
    // A Plan mode turn writes through `edit` only.
    if (open.readOnly) return alone ? open.planEdit === file?.hash : open.planEdit !== undefined;
    // While another turn works, an edit this run did not report is that turn's, which has its own message.
    return alone || !reported || open.planEdit !== undefined || reported.some(name => name.toLowerCase() === GAME_PLAN_FILE);
  }

  /** The message the run answers, with what the user added while it worked. */
  private request(open: OpenPlanRun, position: number | undefined, at: number): GamePlanChangeRequest | null {
    if (!open.conversationId || position === undefined) return null;
    const asked = this.deps.db.prepare(`SELECT id, content FROM messages WHERE conversation_id = ? AND role = 'user' AND steered_run_id IS NULL AND position < ? ORDER BY position DESC LIMIT 1`)
      .get(open.conversationId, position) as { id: string; content: string } | undefined;
    const added = this.deps.db.prepare(`SELECT content FROM messages WHERE conversation_id = ? AND role = 'user' AND position > ? AND created_at <= ? ORDER BY position`)
      .all(open.conversationId, position, at) as Array<{ content: string }>;
    if (!asked && !added.length) return null;
    const text = [asked?.content ?? '', ...added.map(row => row.content)].map(ownWords).filter(Boolean).join('\n');
    return { messageId: asked?.id ?? null, conversationId: open.conversationId, text: text.length > REQUEST_MAX_CHARS ? `${text.slice(0, REQUEST_MAX_CHARS).trimEnd()}…` : text };
  }

  /** What the app's own checks of the run did not find. In an engine it cannot play, the user's try is the check. */
  private async unchecked(project: Project, folder: string, { runId, lean }: OpenPlanRun): Promise<Array<'playtest' | 'comparison'>> {
    const metadata = this.project(project.id)?.metadata ?? project.metadata;
    const artifacts = gameVerifyArtifactDir(this.deps.artifactsRoot, project.id);
    const target = metadata?.gamePlan?.visualTarget;
    const missing: Array<'playtest' | 'comparison'> = [];
    // The lean rules match a picture's look, not its layout, so the comparison is reported and holds nothing back.
    if (!lean && target && metadata?.templateId === 'phaser3-vite' && (await firstScreenReview(artifacts, folder, target)).status !== 'reviewed') missing.push('comparison');
    if (gameEngineHasPlaytest(this.engine(metadata, folder)) && !await stageReplayPassed(artifacts, runId)) missing.push('playtest');
    return missing;
  }

  /** One decision of the user's, made while no run of the project is active. With `resolution` it is about the file, which is written whatever it says. */
  private change(projectId: string, step: (record: GamePlanRecord, file: PlanFile | null) => GamePlanRecord, resolution?: 'accept' | 'restore'): Promise<GamePlanView> {
    return this.inOrder(projectId, async () => {
      const loaded = await this.loadSettled(projectId);
      if (!loaded) throw new GamePlanError(404, 'NOT_FOUND', 'This project has no plan with stages');
      const { project, folder } = loaded;
      // What the user decided about is the plan from before that turn: they have not seen what it left.
      if (loaded.settled) throw new GamePlanError(409, 'CONFLICT', 'A turn has just ended and may have changed the plan. Look at it again first');
      const file = await readPlanFile(folder);
      let record = step(resolution ? loaded.record : this.withHandNotes(loaded.record, file), file);
      const stages = approvedStages(record).length;
      if (!stages) throw new GamePlanError(409, 'GAME_PLAN_NEEDS_STAGE', 'A plan needs at least one stage');
      if (stages > GAME_STAGE_MAX && stages > approvedStages(loaded.record).length) {
        throw new GamePlanError(409, 'GAME_PLAN_FULL', `A plan has at most ${GAME_STAGE_MAX} stages. Decide about the stage to drop first`);
      }
      // An older game's first record is how far its chats say it was, so undoing can tell that from what the user decides now.
      if (!loaded.stored) this.save(projectId, loaded.record);
      if (resolution || !this.undecided(loaded.record, file)) record = await this.tryWriteFile(project, folder, record, resolution === 'restore' ? null : file);
      this.save(projectId, record);
      return this.viewOf(this.project(projectId) ?? project, folder, record);
    });
  }

  /** The user's yes to a waiting change, or taking one back. `after`: what the change said when they were shown it. */
  decide(projectId: string, changeId: string, decision: 'approve' | 'take-back', after?: GamePlanChange['after']): Promise<GamePlanView> {
    return this.change(projectId, record => {
      const change = record.changes.find(item => item.id === changeId);
      if (!change) throw new GamePlanError(404, 'NOT_FOUND', 'No such change in this plan');
      if (after !== undefined && !sameGamePlanText(change.after, after)) throw new GamePlanError(409, 'CONFLICT', 'This change asks for something else by now. Look at it again first');
      const next = decision === 'approve' ? approvePlanChange(record, changeId) : takeBackPlanChange(record, changeId);
      if (!next) {
        throw new GamePlanError(409, 'CONFLICT', decision === 'approve' ? 'This change does not wait for approval any more' : 'This change is already built, or the plan moved on since');
      }
      return next;
    });
  }

  mark(projectId: string, stageId: string, finished: boolean): Promise<GamePlanView> {
    return this.change(projectId, record => {
      const next = markPlanStage(record, stageId, finished);
      if (!next) throw new GamePlanError(404, 'NOT_FOUND', 'No such approved stage in this plan');
      if (next === record) throw new GamePlanError(409, 'GAME_PLAN_NO_BUILT_NOTE', `Ask the AI to write in ${GAME_PLAN_FILE} how this stage came out first`);
      return next;
    });
  }

  /** The user's answer to an edit made outside a turn. `hash` is the file they were shown: a yes is to nothing newer. */
  resolveFile(projectId: string, resolution: 'accept' | 'restore', hash?: string | null): Promise<GamePlanView> {
    return this.change(projectId, (record, file) => {
      if (resolution === 'accept' && !file) throw new GamePlanError(409, 'CONFLICT', `${GAME_PLAN_FILE} is not in the game's folder`);
      if (file && (hash || resolution === 'accept') && file.hash !== hash) throw new GamePlanError(409, 'CONFLICT', `${GAME_PLAN_FILE} was edited again since it was shown. Look at it again first`);
      if (resolution === 'restore' || !file) return withoutUnreadable(record);
      const read = this.parse(record, file.text, file.text === null ? file.problem : null);
      if (!read.document) throw new GamePlanError(422, 'VALIDATION_FAILED', `${GAME_PLAN_FILE} cannot be read as a plan (${read.problem ?? 'it is not a plain file'})`);
      const { unreadable: _repaired, ...rest } = record;
      return applyPlanEdit(rest, read.document, { at: this.now(), runId: null, request: null, accepted: true });
    }, resolution);
  }

  /** The stage a fresh agent looks at now, once for each. A conversation is opened for it, whatever becomes of its turn. */
  look(projectId: string): Promise<{ stage: number; total: number; locale: GamePlanDocument['locale'] }> {
    return this.inOrder(projectId, async () => {
      const loaded = await this.loadSettled(projectId), id = loaded && stageToLookAt(loaded.record);
      if (!loaded || !id || await this.checkedByUser(loaded.project.metadata, loaded.folder)) throw new GamePlanError(409, 'BAD_REQUEST', 'No stage that was just built waits to be compared with its pictures');
      const stages = approvedStages(loaded.record);
      this.save(projectId, { ...loaded.record, looks: { ...loaded.record.looks, [id]: 'done' } });
      return { stage: stages.findIndex(stage => stage.id === id) + 1, total: stages.length, locale: loaded.record.document.locale };
    });
  }

  /** The stage to build next, for a fresh conversation. Null when the plan has no numbered stages. The run that builds it finishes the stage the user tried. */
  next(projectId: string): Promise<{ stage: number; total: number; locale: GamePlanDocument['locale'] } | null> {
    return this.inOrder(projectId, async () => {
      const loaded = await this.loadSettled(projectId);
      if (!loaded) return null;
      const record = this.withHandNotes(loaded.record, await readPlanFile(loaded.folder));
      const stages = approvedStages(record), current = currentStageId(record);
      const mark = current ? record.marks[current] : undefined;
      if (mark?.state === 'doing') {
        const missing = mark.missing?.[0];
        throw new GamePlanError(409, 'BAD_REQUEST', missing === 'built-note' ? `Ask the AI to write in ${GAME_PLAN_FILE} how this stage came out before continuing`
          : missing === 'playtest' ? 'Run a passing input replay for this stage before continuing'
            : missing === 'comparison' ? 'Compare the first playable screen with its target picture before continuing'
              : 'Finish the current stage before moving on', missing);
      }
      // The turn's note has the AI build this first, so a message that asks for the next stage would contradict it.
      if (mark && record.changes.some(change => change.stageId === current && changeWork(record, change) === 'build')) {
        throw new GamePlanError(409, 'BAD_REQUEST', 'Something agreed for the current stage is not built yet. Say "go on" in the chat to have it built first');
      }
      const at = stages.findIndex(stage => stage.id !== current && !record.marks[stage.id]);
      const index = mark ? at : stages.findIndex(stage => stage.id === current);
      if (index < 0) throw new GamePlanError(409, 'LAST_STAGE_DONE', 'The last stage of the plan is already built');
      return { stage: index + 1, total: stages.length, locale: record.document.locale };
    });
  }

  /** One passage of the file, for a turn that cannot write files itself. The run's end reads it like any other edit. */
  edit(projectId: string, runId: string | null, request: EditGamePlanRequest): Promise<GamePlanFileState> {
    // The file, the agent's tool and the user's shell can each have their own line ends.
    const plain = (value: string) => value.replace(/\r\n/gu, '\n');
    const find = plain(request.find), replace = plain(request.replace);
    return this.inOrder(projectId, async () => {
      const loaded = this.load(projectId);
      if (!loaded) throw new GamePlanError(404, 'NOT_FOUND', 'This project has no plan with stages');
      const { project, folder } = loaded;
      let { record } = loaded;
      const open = record.runs.find(run => run.runId === runId);
      let file = await readPlanFile(folder);
      if (open?.editedOutside || (open?.readOnly && record.runs.length === 1 && file?.hash !== open.planEdit && this.editedOutside(record, file))) {
        throw new GamePlanError(409, 'CONFLICT', `${GAME_PLAN_FILE} was edited outside a turn and the user has not decided about it yet`);
      }
      if (!file || (record.fileBehind && file.hash === record.file?.hash)) {
        record = await this.writeFile(project, folder, record, null);
        this.save(projectId, record);
        file = await readPlanFile(folder);
      }
      if (file?.text === null) throw new GamePlanError(409, 'CONFLICT', `${GAME_PLAN_FILE} cannot be read (${file.problem ?? 'it is not a plain file'})`);
      const text = plain(file?.text ?? '');
      const at = find ? text.indexOf(find) : -1;
      if (at < 0) throw new GamePlanError(422, 'VALIDATION_FAILED', `The passage to replace is not in ${GAME_PLAN_FILE}. Read the file and copy the passage exactly`);
      if (text.indexOf(find, at + 1) >= 0) throw new GamePlanError(422, 'VALIDATION_FAILED', `The passage to replace occurs more than once in ${GAME_PLAN_FILE}. Use a longer one`);
      const edited = text.slice(0, at) + replace + text.slice(at + find.length);
      const read = this.parse(record, edited);
      if (!read.document) throw new GamePlanError(422, 'VALIDATION_FAILED', `The plan could not be read after this edit (${read.problem}), so nothing was changed`);
      const planEditHash = await writePlanFile(folder, edited);
      // No tool reports this as a write, and it has to outlive a restart.
      if (open && this.project(projectId)) this.store.write(projectId, { ...record, runs: record.runs.map(run => run === open ? { ...run, planEdit: planEditHash } : run) }, this.now());
      return this.stateOf(record, await readPlanFile(folder));
    });
  }

  /** The game's files went back to how they were at `at`; what the runs in `keepRunIds` changed stayed. */
  restored(projectId: string, at: number, keepRunIds: readonly string[] = []): Promise<void> {
    return this.inOrder(projectId, async () => {
      // Also in a game whose plan the app does not keep.
      await forgetOpenGameFaults(gameVerifyArtifactDir(this.deps.artifactsRoot, projectId), at, keepRunIds)
        .catch(error => console.warn('[open-faults] what checks found did not go back with the game', { projectId, error }));
      const loaded = await this.loadSettled(projectId);
      if (!loaded) return;
      const { project, folder, record: current } = loaded;
      const began = loaded.stored ? this.store.beganAt(projectId) : null;
      let earlier = began === null ? current : this.store.versionAt(projectId, at)!;
      if (earlier.fromChats && (began === null || at < began)) {
        // The first record of an older game has all its progress. Before it, the replies up to then say how far the game was.
        earlier = { ...earlier, marks: marksFromReplies(earlier.document, this.replies(projectId, at)) };
      } else if (began === null) return;
      let record = restorePlanRecord(current, earlier, new Set(keepRunIds));
      const file = await readPlanFile(folder).catch(error => { console.warn('[game-plan] the plan went back without its file', { projectId, error }); });
      // A note the user wrote by hand since the last turn is no turn's to take along.
      const byHand = this.withHandNotes(current, file ?? null).document.stages.filter((stage, i) => stage.built !== current.document.stages[i]?.built && record.marks[stage.id]);
      if (byHand.length) record = readyWithNote(withNotes(record, new Map(byHand.map(stage => [stage.id, stage.built]))));
      if (file === undefined) record = { ...record, fileBehind: true };
      // A file that an undone turn left broken goes back too. Only the user's own edit waits for them.
      else if (!this.editedOutside(current, file)) record = await this.tryWriteFile(project, folder, record, file);
      this.save(projectId, record);
      await forgetGameMoments(gameVerifyArtifactDir(this.deps.artifactsRoot, projectId), at, keepRunIds)
        .catch(error => console.warn('[game-moments] what was seen did not go back with the plan', { projectId, error }));
    });
  }

  /** A copied game keeps its plan and progress. */
  copied(fromId: string, toId: string): Promise<void> {
    return this.inOrder(fromId, async () => {
      await copyOpenGameFaults(gameVerifyArtifactDir(this.deps.artifactsRoot, fromId), gameVerifyArtifactDir(this.deps.artifactsRoot, toId))
        .catch(error => console.warn('[open-faults] what checks found was not copied', { toId, error }));
      // The chats are not copied, so an older game's progress and a lost run's request have to be read from them now.
      const record = (await this.loadSettled(fromId).catch(() => this.load(fromId)))?.record, copy = this.project(toId);
      if (!record || !copy?.metadata?.gamePlan) return;
      const folder = resolveProjectDir(this.deps.projectsRoot, toId, copy.metadata) as string;
      this.save(toId, { ...record, runs: [], file: record.file && { ...record.file, folder }, ...(record.undoneEdit ? { undoneEdit: { text: record.undoneEdit.text } } : {}) });
      await copyGameMoments(gameVerifyArtifactDir(this.deps.artifactsRoot, fromId), gameVerifyArtifactDir(this.deps.artifactsRoot, toId))
        .catch(error => console.warn('[game-moments] what was seen was not copied', { toId, error }));
    });
  }
}
