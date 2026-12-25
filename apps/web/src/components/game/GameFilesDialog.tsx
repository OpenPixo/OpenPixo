import { useEffect, useId, useState } from 'react';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from '@openpixo/components';
import type { GameFileReview, PublicGameFile } from '@openpixo/contracts';
import { useT } from '../../i18n';
import styles from './GameFilesDialog.module.css';

/** A selection lives for one action. Reopening always inspects the current project. */
export function GameFilesDialog({ projectId, forExport = false, confirmLabel, onConfirm, onClose }: {
  projectId: string;
  /** For a file on the user's own disk, which takes more file types than a public link. */
  forExport?: boolean;
  confirmLabel: string;
  onConfirm: (files: PublicGameFile[]) => void;
  onClose: () => void;
}) {
  const title = useId();
  const t = useT();
  const [files, setFiles] = useState<PublicGameFile[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(() => new Set(['index.html']));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/game/export?review=${forExport ? 'export' : '1'}`, { signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const review = await response.json() as GameFileReview;
        if (!Array.isArray(review.files) || !review.files.some(file => file.path === 'index.html')) throw new Error();
        if (!signal.aborted) setFiles(review.files);
      } catch { if (!signal.aborted) setFailed(true); }
    })();
    return () => controller.abort();
  }, [projectId, forExport]);

  return (
    <Dialog ariaLabelledBy={title} layout="sectioned" onClose={onClose}>
      <DialogHeader><DialogTitle id={title}>{t('gameShare.filesTitle')}</DialogTitle></DialogHeader>
      <DialogBody>
        <p>{t('gameShare.filesHint')}</p>
        {failed ? <p role="alert">{t('gameShare.filesError')}</p> : !files ? <p role="status">{t('gameShare.loading')}</p> :
          <div className={styles.list}>
            {files.map(file => (
              <label className={styles.row} key={file.path}>
                <input type="checkbox" checked={selected.has(file.path)} disabled={file.path === 'index.html'}
                  onChange={event => {
                    const checked = event.currentTarget.checked;
                    setSelected(previous => {
                      const next = new Set(previous);
                      if (checked) next.add(file.path);
                      else next.delete(file.path);
                      return next;
                    });
                  }} />
                <bdi title={file.sha256}>{file.path}</bdi>
                <small>{file.size.toLocaleString()} B</small>
              </label>
            ))}
          </div>}
      </DialogBody>
      <DialogFooter>
        <Button size="sm" variant="ghost" onClick={onClose}>{t('gameShare.back')}</Button>
        <Button size="sm" variant="primary" disabled={!files}
          onClick={() => files && onConfirm(files.filter(file => selected.has(file.path)))}>{confirmLabel}</Button>
      </DialogFooter>
    </Dialog>
  );
}
