import { useId, useRef, useState } from 'react';
import { Button } from '@openpixo/components';
import { RotateCcw } from 'lucide-react';
import { useT } from '../../i18n';
import { hasRunChanges } from '../checkpoints/client';
import { CheckpointRestoreConfirm, undoneMessage } from '../checkpoints/CheckpointRestoreConfirm';
import { useProjectCheckpoints } from '../checkpoints/useProjectCheckpoints';
import { Toast } from '../Toast';
import styles from './RunCheckpointUndo.module.css';

/** Only mounted on the last execution shell of a terminal physical run. */
export function RunCheckpointUndo({ projectId, runId }: { projectId: string; runId: string }) {
  const t = useT();
  const anchor = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const [open, setOpen] = useState(false);
  const [undone, setUndone] = useState<string | null>(null);
  const { data } = useProjectCheckpoints(projectId);
  const checkpoint = data?.status === 'available' ? data.checkpoints.find(item => item.runId === runId) : undefined;
  if (!checkpoint || data?.status !== 'available') return null;
  // A button that can never work only asks what it would undo.
  if (!hasRunChanges(checkpoint)) return null;
  return <>
    <Button ref={anchor} variant="ghost" size="sm" className={styles.action} disabled={data.busy}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={popoverId}
      title={data.busy ? t('checkpoint.busy') : undefined}
      onClick={event => { event.preventDefault(); event.stopPropagation(); setUndone(null); setOpen(true); }}>
      <RotateCcw size={12} aria-hidden="true" />{t('checkpoint.undo')}
    </Button>
    {undone ? <Toast message={undone} tone="success" ttlMs={8000} portalToBody onDismiss={() => setUndone(null)} /> : null}
    <CheckpointRestoreConfirm projectId={projectId} checkpoint={checkpoint} open={open} anchor={anchor} popoverId={popoverId}
      scope="run" onClose={() => setOpen(false)} onRestored={result => setUndone(undoneMessage(t, result))} />
  </>;
}
