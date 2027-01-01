import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from '@openpixo/components';
import type { CheckpointRestoreScope, GetProjectCheckpointResponse, ProjectCheckpoint, RestoreProjectCheckpointResponse } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { userMessageTitle } from '../../runtime/chat/app-ask';
import { useShownGamePlan } from '../game-plan/useGamePlan';
import { CheckpointRequestError, getProjectCheckpoint, restoreProjectCheckpoint } from './client';
import styles from './Checkpoints.module.css';

/**
 * What undoing one run does to the runs that went at the same time: the files it also puts back that
 * they changed too, or that changed while they ran with no run saying it wrote them, and the files it
 * keeps because only they changed them. Nothing for a run that ran alone.
 */
export function CheckpointOverlapNotes({ preview }: { preview: GetProjectCheckpointResponse }) {
  const t = useT();
  const files = preview.overlapFiles ?? [];
  const kept = (preview.keptFiles ?? []).filter(file => file.reason === 'other_run');
  if (!files.length && !kept.length) return null;
  const summaries = new Map((preview.checkpoint.overlap?.runs ?? []).map(run => [run.runId, userMessageTitle(run.summary, t).replace(/\s+/gu, ' ').trim()]));
  const names = (ids: readonly string[]) => [...new Set(ids)].map(id => {
    const summary = summaries.get(id);
    return summary ? t('checkpoint.overlapRunName', { summary: summary.length > 40 ? `${summary.slice(0, 39)}…` : summary }) : t('checkpoint.overlapRunUnnamed');
  }).join(t('checkpoint.overlapRunSeparator'));
  const shared = files.filter(file => file.kind === 'shared');
  const unattributed = files.filter(file => file.kind === 'unattributed');
  return <div className={styles.overlap} data-testid="checkpoint-overlap">
    {shared.length ? <div role="note">
      <p>{t('checkpoint.overlapShared', { runs: names(shared.flatMap(file => file.runIds)) })}</p>
      <FileList files={shared} />
    </div> : null}
    {unattributed.length ? <div role="note">
      <p>{t('checkpoint.overlapUnattributed', { runs: names(unattributed.flatMap(file => file.runIds)) })}</p>
      <FileList files={unattributed} />
    </div> : null}
    {kept.length ? <div>
      <p>{t('checkpoint.overlapKept', { count: kept.length })}</p>
      <FileList files={kept} />
    </div> : null}
  </div>;
}

function FileList({ files }: { files: readonly { path: string }[] }) {
  return <ul className={styles.files}>{files.map(file => <li key={file.path}><code>{file.path}</code></li>)}</ul>;
}

/**
 * What undoing a run puts back and what it leaves alone. The switch is for the files that no step of
 * the AI mentions. In a game that OpenPixo began they go back with the rest, and only a closed line
 * tells of them: most people never touch a file, and could not say of one whose it is.
 */
function RunUndoFiles({ preview, includeUnknown, onIncludeUnknown }: {
  preview: GetProjectCheckpointResponse; includeUnknown: boolean; onIncludeUnknown: (value: boolean) => void;
}) {
  const t = useT();
  const kept = (reason: 'user' | 'unknown') => (preview.keptFiles ?? []).filter(file => file.reason === reason);
  const unknown = kept('unknown');
  const own = kept('user');
  const named = (paths: readonly string[] | undefined) => (paths ?? []).map(path => ({ path }));
  const merged = named(preview.mergedFiles);
  const edited = named(preview.editedFiles);
  const mixed = named(preview.mixedFiles);
  const unnamed = preview.currentChanges.filter(file => preview.unknownFiles?.includes(file.path));
  const back = includeUnknown ? [...preview.currentChanges, ...unknown] : preview.currentChanges.filter(file => !unnamed.includes(file));
  const goesBackToo = <label className={styles.switchRow}>
    <span>{t('checkpoint.undoUnknownSwitch')}</span>
    <input type="checkbox" role="switch" className={styles.switch} checked={includeUnknown} onChange={event => onIncludeUnknown(event.target.checked)} />
  </label>;
  return <>
    {back.length ? <div>
      <p>{t('checkpoint.undoFiles', { count: back.length })}</p>
      <FileList files={back} />
    </div> : <p>{t('checkpoint.undoNothing')}</p>}
    {preview.laterRunCount ? <p>{t('checkpoint.undoLater')}</p> : null}
    {merged.length ? <div data-testid="undo-merged">
      <p>{t('checkpoint.undoMerged')}</p>
      <FileList files={merged} />
    </div> : null}
    {edited.length ? <div className={styles.overlap} role="note" data-testid="undo-edited">
      <p>{t('checkpoint.undoEdited')}</p>
      <FileList files={edited} />
    </div> : null}
    {mixed.length ? <div className={styles.overlap} role="note" data-testid="undo-mixed">
      <p>{t('checkpoint.undoMixed')}</p>
      <FileList files={mixed} />
    </div> : null}
    <CheckpointOverlapNotes preview={preview} />
    {unknown.length ? <div data-testid="undo-unknown">
      <p>{t('checkpoint.undoUnknown')}</p>
      <FileList files={unknown} />
      {goesBackToo}
    </div> : unnamed.length ? <details className={styles.unnamed} open={own.length > 0 || edited.length > 0 || merged.length > 0} data-testid="undo-unnamed">
      <summary>{t('checkpoint.undoUnnamed', { count: unnamed.length })}</summary>
      <p>{t('checkpoint.undoUnnamedBody')}</p>
      <FileList files={unnamed} />
      {goesBackToo}
    </details> : null}
    {own.length ? <div data-testid="undo-kept">
      <p>{t('checkpoint.undoKept')}</p>
      <FileList files={own} />
    </div> : null}
  </>;
}

/** What an undo did, and where to find what it could not keep. */
export function undoneMessage(t: ReturnType<typeof useT>, { restoredFiles, keptFiles, lostFiles }: RestoreProjectCheckpointResponse): string {
  const done = keptFiles?.length
    ? t('panel.changes.restoredKept', { count: restoredFiles.length, kept: keptFiles.length })
    : t('panel.changes.restored', { count: restoredFiles.length });
  return lostFiles?.length ? `${done} ${t('checkpoint.undoLost', { count: lostFiles.length })}` : done;
}

export function checkpointErrorKey(error: unknown) {
  const code = error instanceof CheckpointRequestError ? error.code : '';
  return code === 'CHECKPOINT_BUSY' ? 'checkpoint.busy' : code === 'CHECKPOINT_WORKTREE_CONFLICT' ? 'checkpoint.conflict' : 'checkpoint.failed';
}

/**
 * `scope: 'run'` (every undo of a turn) takes back what the AI did, leaves the user's own work and
 * that of runs going at the same time alone, and names both. Snapshot history restores the whole
 * project (`project`, the default).
 */
export function CheckpointRestoreConfirm({ projectId, checkpoint, open, onClose, onRestored, anchor, popoverId, scope = 'project' }: {
  projectId: string; checkpoint: ProjectCheckpoint; open: boolean; onClose: () => void; onRestored?: (result: RestoreProjectCheckpointResponse) => void;
  anchor?: RefObject<HTMLElement>;
  popoverId?: string;
  scope?: CheckpointRestoreScope;
}) {
  const t = useT();
  const plan = useShownGamePlan(projectId);
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<GetProjectCheckpointResponse | null>(null);
  const [error, setError] = useState<ReturnType<typeof checkpointErrorKey> | null>(null);
  const [saving, setSaving] = useState(false);
  const [includeUnknown, setIncludeUnknown] = useState(false);
  const ofRun = scope === 'run';
  const asked = Boolean(preview?.unknownFiles?.length || preview?.keptFiles?.some(file => file.reason === 'unknown'));
  const nothing = !includeUnknown && (preview?.currentChanges.length ?? 0) <= (preview?.unknownFiles?.length ?? 0);
  const [position, setPosition] = useState({ left: 12, top: 12 });
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setPreview(null); setError(null); setIncludeUnknown(false);
    void getProjectCheckpoint(projectId, checkpoint.id, controller.signal, scope).then(
      result => { if (!controller.signal.aborted) { setPreview(result); setIncludeUnknown(Boolean(result.unknownFiles?.length)); } },
      failure => { if (!controller.signal.aborted) setError(checkpointErrorKey(failure)); },
    );
    return () => controller.abort();
  }, [projectId, checkpoint.id, open, scope]);
  useLayoutEffect(() => {
    if (!open || !anchor?.current) return;
    const place = () => {
      const rect = anchor.current!.getBoundingClientRect();
      const height = panel.current?.offsetHeight ?? 340;
      setPosition({ left: Math.max(12, Math.min(rect.right - 400, window.innerWidth - 412)),
        top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - height - 12)) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, anchor, preview, error]);
  useEffect(() => {
    if (!open || !anchor) return;
    cancel.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!saving && !panel.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) { event.preventDefault(); onClose(); anchor.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open, anchor, saving, onClose]);
  const restore = async () => {
    if (!preview || preview.busy || saving) return;
    setSaving(true); setError(null);
    try {
      const result = await restoreProjectCheckpoint(projectId, checkpoint.id, scope, asked ? includeUnknown : undefined);
      onRestored?.(result); onClose(); anchor?.current?.focus();
    }
    catch (failure) { setError(checkpointErrorKey(failure)); }
    finally { setSaving(false); }
  };
  const content = <>
    <DialogHeader><DialogTitle id={id}>{t(ofRun ? 'checkpoint.undoTitle' : 'checkpoint.restoreTitle')}</DialogTitle></DialogHeader>
    <DialogBody className={styles.text}>
      <p>{t(ofRun ? 'checkpoint.undoDescription' : 'checkpoint.restoreDescription')}</p>
      {ofRun && !checkpoint.unknownChanges ? <p>{t('checkpoint.undoNotNoted')}</p> : null}
      {plan ? <p>{t('gamePlan.goesBack')}</p> : null}
      <p className={styles.summary} title={checkpoint.summary}>{userMessageTitle(checkpoint.summary, t) || t('checkpoint.noSummary')}</p>
      {!preview && !error ? <p role="status">{t('checkpoint.loading')}</p> : null}
      {preview ? <>
        {ofRun ? <RunUndoFiles preview={preview} includeUnknown={includeUnknown} onIncludeUnknown={setIncludeUnknown} /> : <>
          <p>{t('checkpoint.files', { count: preview.currentChanges.length })}</p>
          <FileList files={preview.currentChanges} />
          {preview.currentChanges.length === 0 ? <p>{t('checkpoint.noChanges')}</p> : null}
        </>}
        {preview.busy ? <p role="status">{t('checkpoint.busy')}</p> : null}
      </> : null}
      {error ? <p role="alert">{t(error)}</p> : null}
    </DialogBody>
    <DialogFooter>
      <Button ref={cancel} variant="ghost" disabled={saving} onClick={() => { onClose(); anchor?.current?.focus(); }}>{t('checkpoint.cancel')}</Button>
      <Button variant="danger" disabled={saving || !preview || preview.busy || nothing} onClick={() => void restore()}>{t(ofRun ? 'checkpoint.undoConfirm' : 'checkpoint.restore')}</Button>
    </DialogFooter>
  </>;
  if (!anchor) return <Dialog open={open} size="sm" role="alertdialog" ariaLabelledBy={id} onClose={onClose}
    closeOnBackdrop={!saving} closeOnEscape={!saving} initialFocusRef={cancel}>{content}</Dialog>;
  if (typeof document === 'undefined') return null;
  return createPortal(<div ref={panel} id={popoverId} role="dialog" aria-labelledby={id} aria-hidden={!open}
    data-open={open} className={styles.popover} style={position}>{content}</div>, document.body);
}
