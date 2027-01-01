/** Local Git snapshots owned by a project, independent of the user's branch and index. */
export interface CheckpointFileChange {
  path: string;
  status: 'added' | 'modified' | 'deleted';
}

export interface ProjectCheckpoint {
  id: string;
  runId: string | null;
  conversationId: string | null;
  createdAt: string;
  summary: string;
  kind: 'run' | 'before_restore';
  /** Files changed between this snapshot and its predecessor (or HEAD). */
  changedFileCount: number;
  /**
   * Frozen at run completion; null while completion has not been recorded. The files the run
   * changed: those it reported writing, those the daemon wrote for it, and those that changed while
   * it ran and that one of its steps names. In a game that OpenPixo began also those that no step
   * names (`unknownChanges`). Older checkpoints (no `unknownChanges`) list every file
   * that changed meanwhile, or with `overlap` every one that did while it was the only run.
   */
  runChanges: CheckpointFileChange[] | null;
  /**
   * Files that changed while the run ran and that none of its steps names: perhaps the user's own
   * work in another program, perhaps what a script of the run wrote. In a game that OpenPixo began
   * they count as the run's and are in `runChanges` too. Absent from older checkpoints.
   */
  unknownChanges?: CheckpointFileChange[];
  /** Files of `runChanges` that changed meanwhile by more than what the run's own edits say. */
  alsoEdited?: CheckpointAlsoEditedFile[];
  completedAt: string | null;
  /** Set at completion when other runs of the project ran at the same time; absent otherwise. */
  overlap?: CheckpointRunOverlap;
}

/**
 * A file the run edited and that changed during the run by more than those edits.
 * - `kept`: the rest is the user's. Undoing the run takes only its own lines out.
 * - Otherwise nobody can tell whose the rest is, a script's or the user's, and undoing the run puts
 *   the file back whole.
 */
export interface CheckpointAlsoEditedFile {
  path: string;
  kept: boolean;
}

/** Another run of the same project that ran while a checkpoint's run did. */
export interface CheckpointOverlappingRun {
  runId: string;
  conversationId: string | null;
  /** That run's request, from its own checkpoint; empty when it took none. */
  summary: string;
}

/** A file and the overlapping runs it concerns (ids from `CheckpointRunOverlap.runs`). */
export interface CheckpointOverlapFile {
  path: string;
  runIds: string[];
}

export interface CheckpointRunOverlap {
  /** Oldest first. */
  runs: CheckpointOverlappingRun[];
  /** Files in `runChanges` that one of `runs` changed too. */
  shared: CheckpointOverlapFile[];
  /**
   * Files that changed while this run and one of `runs` (`runIds`) were both running, and that no
   * run reported writing: a script or a command wrote them. They are not in `runChanges`.
   */
  unattributed: (CheckpointFileChange & { runIds: string[] })[];
}

/**
 * What a restore puts back.
 * - `project`: the whole project returns to the snapshot, later edits included (snapshot history).
 * - `run`: undo one run. Takes back what it and the runs after it changed. Everything else stays as
 *   it is (`CheckpointKeptFile`), also in a file one of them changed later on: that returns to how
 *   it was just before. In a text file that the user changed as well only the runs' lines go, as
 *   far as the two can be told apart (`mergedFiles`).
 */
export type CheckpointRestoreScope = 'project' | 'run';

/**
 * A file that undoing a run leaves alone, and why.
 * - `user`: it changed while no run was going, so the user did it.
 * - `unknown`: it changed while a run was going and no step of the run names it (see `includeUnknown`).
 * - `other_run`: only a run that overlapped the undone one changed it.
 */
export interface CheckpointKeptFile extends CheckpointFileChange {
  reason: 'user' | 'unknown' | 'other_run';
}

export type CheckpointUnavailableReason =
  | 'not_git'
  | 'git_unavailable'
  | 'not_project_root'
  | 'unsupported_repository'
  | 'repository_unavailable'
  /** Not its own repository, and too large to snapshot on every run. */
  | 'project_too_large';

export type ListProjectCheckpointsResponse =
  | { status: 'available'; checkpoints: ProjectCheckpoint[]; busy: boolean }
  | { status: 'unavailable'; reason: CheckpointUnavailableReason; checkpoints: [] };

/** `GET /api/projects/:id/checkpoints/:checkpointId[?scope=run]` */
export interface GetProjectCheckpointResponse {
  checkpoint: ProjectCheckpoint;
  /**
   * What a restore with `scope` would put back, against the current files: restoring can also undo
   * edits made after this run. With `run` scope, without what `keptFiles` lists.
   */
  currentChanges: CheckpointFileChange[];
  busy: boolean;
  /** Absent from daemons before 2026-12-22, which only restored a whole project. */
  scope?: CheckpointRestoreScope;
  /**
   * `run` scope: files in `currentChanges` that a run overlapping this one changed too (`shared`),
   * or that changed while it ran and no run reported writing (`unattributed`). Putting them back
   * also drops that run's changes in them.
   */
  overlapFiles?: (CheckpointOverlapFile & { kind: 'shared' | 'unattributed' })[];
  /** `run` scope: files that differ from before the run and stay as they are. */
  keptFiles?: CheckpointKeptFile[];
  /** `run` scope: files in `currentChanges` that no step of a run names. `includeUnknown: false` leaves them alone. */
  unknownFiles?: string[];
  /** `run` scope: files in `currentChanges` from which only the runs' lines go. What else changed in them stays. */
  mergedFiles?: string[];
  /** `run` scope: files in `currentChanges` that were changed again after a run. Those later edits cannot be kept and go too. */
  editedFiles?: string[];
  /** `run` scope: files in `currentChanges` that perhaps the user edited too while a run was going (`alsoEdited`, not `kept`). Such edits go too. */
  mixedFiles?: string[];
  /** `run` scope: how many later runs have changes in `currentChanges`. */
  laterRunCount?: number;
}

/**
 * Thin signal on `/api/projects/:id/events`: a checkpoint was taken, finished or restored, or the
 * project is free again after a run. Read the list again.
 */
export interface CheckpointsChangedSsePayload {
  type: 'checkpoints-changed';
  projectId: string;
  at: number;
}

export interface RestoreProjectCheckpointRequest {
  confirmed: true;
  /** Default `project`. */
  scope?: CheckpointRestoreScope;
  /**
   * `run` scope: whether files go back that changed while a run was going and that no step of it
   * names. Default: those that count as the run's (`unknownChanges` in `runChanges`) do, others stay.
   */
  includeUnknown?: boolean;
}

export interface RestoreProjectCheckpointResponse {
  checkpoint: ProjectCheckpoint;
  backupCheckpoint: ProjectCheckpoint;
  restoredFiles: CheckpointFileChange[];
  /** `run` scope: files that differ from before the run and were left as they are. */
  keptFiles?: CheckpointKeptFile[];
  /** `run` scope: as in the preview. */
  mergedFiles?: string[];
  /** `run` scope: files with changes that are, or may be, the user's and could not be kept. They are in `backupCheckpoint`. */
  lostFiles?: string[];
}

export interface EnableProjectCheckpointsRequest {
  confirmed: true;
}

export type EnableProjectCheckpointsResponse = ListProjectCheckpointsResponse;

/**
 * Which state a checkpoint diff compares the checkpoint against.
 * - `run_end`: the project as the run left it, frozen at run completion.
 * - `working_tree`: the current files, used while the run is still going or
 *   for a checkpoint whose end state was never recorded.
 */
export type CheckpointDiffTarget = 'run_end' | 'working_tree';

export interface CheckpointDiffLine {
  kind: 'context' | 'add' | 'del';
  text: string;
}

export interface CheckpointDiffHunk {
  /** The unified-diff hunk header, e.g. `@@ -1,4 +1,5 @@ function jump()`. */
  header: string;
  lines: CheckpointDiffLine[];
}

/**
 * One file's change made by a checkpoint's run: the checkpoint snapshot (the
 * project when the run started) against the run's end state. Large files and
 * long diffs are cut at a size cap and flagged `truncated`; binary files carry
 * no hunks.
 */
export interface ProjectCheckpointFileDiff {
  path: string;
  status: CheckpointFileChange['status'];
  binary: boolean;
  hunks: CheckpointDiffHunk[];
  truncated: boolean;
  /** Added / deleted line counts; null for binary files. */
  additions: number | null;
  deletions: number | null;
}

/** `GET /api/projects/:id/checkpoints/:checkpointId/diff?path=<rel>` */
export interface GetProjectCheckpointFileDiffResponse extends ProjectCheckpointFileDiff {
  checkpointId: string;
  target: CheckpointDiffTarget;
}

/** `GET /api/projects/:id/checkpoints/:checkpointId/diff` (no `path`): every changed file. */
export interface GetProjectCheckpointDiffResponse {
  checkpointId: string;
  target: CheckpointDiffTarget;
  files: ProjectCheckpointFileDiff[];
  /** True when the changed-file count exceeded the cap and `files` is incomplete. */
  truncated: boolean;
}

/** `side` of `GET /api/projects/:id/checkpoints/:checkpointId/file?path=<rel>&side=` (raw bytes). */
export type CheckpointFileSide = 'before' | 'after';

/** Caps shared by the daemon and its readers; a capped item says `truncated`. */
export const CHECKPOINT_DIFF_LIMITS = {
  /** A side larger than this is not diffed line by line. */
  maxDiffBlobBytes: 512 * 1024,
  /** Diff lines kept per file. */
  maxFileLines: 2_000,
  /** Diff lines kept across one all-files response. */
  maxTotalLines: 8_000,
  /** Characters kept per diff line. */
  maxLineChars: 1_000,
  /** Files listed in one all-files response. */
  maxFiles: 200,
  /** Largest file version served raw by the `file` endpoint. */
  maxRawFileBytes: 20 * 1024 * 1024,
} as const;
