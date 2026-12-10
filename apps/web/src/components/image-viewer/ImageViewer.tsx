import { useCallback, useMemo, useState } from 'react';
import type { ProjectFile } from '@openpixo/contracts';
import { Button } from '@openpixo/components';
import { useT } from '../../i18n';
import { appendResourceQuery } from '../../lib/resource-url';
import { projectFileUrl } from '../../providers/registry';
import { Icon } from '../Icon';
import { ViewerAddToChat } from '../files/ViewerAddToChat';
import { ImageEditorDialog } from '../image-editor/ImageEditorDialog';
import { ImageCanvas } from './ImageCanvas';
import { ImageLightbox, type LightboxImageItem } from './ImageLightbox';
import { sendImageItemToChat } from './send-image-to-chat';
import { folderImages, siblingImages, type Size } from './image-view';
import styles from './ImageViewer.module.css';

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function baseName(path: string): string {
  return path.split('/').pop() || path;
}

export function ImageViewer({
  projectId,
  file,
  viewerOnly = false,
  fileNames,
  onStep,
  onFileSaved,
  onOpenFile,
}: {
  projectId: string;
  file: ProjectFile;
  viewerOnly?: boolean;
  /** Every file name in the project, for stepping through this folder's images. */
  fileNames?: readonly string[];
  /** Show a sibling image in place of this one. */
  onStep?: (name: string) => void;
  /** Refresh the project's file list after an edit wrote a new file. */
  onFileSaved?: () => Promise<void> | void;
  /** Open a file (the edit's result) in the panel. */
  onOpenFile?: (name: string) => void;
}) {
  const t = useT();
  const url = appendResourceQuery(projectFileUrl(projectId, file.name), `v=${Math.round(file.mtime)}`);

  const [natural, setNatural] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  // The lightbox outlives the picture: stepping in it shows the next file in this same viewer.
  const [expanded, setExpanded] = useState(false);

  // Size, load failure and the editor belong to one picture; another file (or a new version) starts clean.
  const fileKey = `${file.name}:${file.mtime}`;
  const [shownKey, setShownKey] = useState(fileKey);
  if (shownKey !== fileKey) {
    setShownKey(fileKey);
    setNatural(null);
    setFailed(false);
    setEditing(false);
  }

  const siblings = useMemo(
    () => (fileNames && onStep ? siblingImages(fileNames, file.name) : null),
    [fileNames, onStep, file.name],
  );

  const step = useCallback((direction: 'previous' | 'next') => {
    const target = siblings?.[direction];
    if (target && onStep) onStep(target);
  }, [siblings, onStep]);

  const siblingList = useMemo(
    () => (fileNames && onStep ? folderImages(fileNames, file.name) : [file.name]),
    [fileNames, onStep, file.name],
  );

  // The open picture is always in the lightbox, even before the file list has caught up with it.
  const lightboxNames = useMemo(
    () => (siblingList.includes(file.name) ? siblingList : [file.name]),
    [siblingList, file.name],
  );
  const lightboxIndex = Math.max(0, lightboxNames.indexOf(file.name));

  const lightboxItems = useMemo<LightboxImageItem[]>(() => {
    return lightboxNames.map((name) => {
      const current = name === file.name;
      return {
        key: current ? `${name}:${file.mtime}` : name,
        src: current ? url : projectFileUrl(projectId, name),
        title: baseName(name),
        alt: name,
        sizeBytes: current ? file.size : undefined,
        projectId,
        projectPath: name,
        mtime: current ? file.mtime : undefined,
        downloadUrl: projectFileUrl(projectId, name),
        downloadName: baseName(name),
      };
    });
  }, [lightboxNames, file.name, file.mtime, file.size, projectId, url]);

  const canEdit = !viewerOnly && !!natural && !failed;

  return (
    <div className="viewer image-viewer">
      <div className={`viewer-toolbar ${styles.toolbar}`}>
        <div className="viewer-toolbar-left">
          <span className="viewer-meta">
            {t('fileViewer.imageMeta', { size: humanSize(file.size) })}
            {natural ? <> · {t('fileViewer.imageViewer.dimensions', { width: natural.width, height: natural.height })}</> : null}
          </span>
          {siblings && siblings.total > 1 ? (
            <span className={styles.stepper}>
              <Button
                variant="ghost"
                size="icon"
                className={styles.iconButton}
                aria-label={t('fileViewer.imageViewer.previous')}
                title={t('fileViewer.imageViewer.previous')}
                onClick={() => step('previous')}
              >
                <Icon name="chevron-left" size={14} />
              </Button>
              <span className={styles.counter}>
                {t('fileViewer.imageViewer.counter', { index: siblings.index + 1, total: siblings.total })}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className={styles.iconButton}
                aria-label={t('fileViewer.imageViewer.next')}
                title={t('fileViewer.imageViewer.next')}
                onClick={() => step('next')}
              >
                <Icon name="chevron-right" size={14} />
              </Button>
            </span>
          ) : null}
        </div>
        <div className="viewer-toolbar-actions">
          {canEdit ? (
            <button
              type="button"
              className="ghost-link"
              data-testid="image-viewer-edit"
              title={t('fileViewer.imageViewer.editTitle')}
              onClick={() => setEditing(true)}
            >
              <Icon name="crop" size={13} />
              {t('fileViewer.imageViewer.edit')}
            </button>
          ) : null}
          <ViewerAddToChat file={file} />
          <a className="ghost-link" href={projectFileUrl(projectId, file.name)} download={file.name}>
            {t('fileViewer.download')}
          </a>
          <a className="ghost-link" href={projectFileUrl(projectId, file.name)} target="_blank" rel="noreferrer noopener">
            {t('fileViewer.open')}
          </a>
        </div>
      </div>

      <div className={`viewer-body ${styles.body}`}>
        <ImageCanvas
          key={`${file.name}:${file.mtime}`}
          src={url}
          alt={file.name}
          shortcutsDisabled={editing || expanded}
          onStep={siblings && siblings.total > 1 ? step : undefined}
          onExpand={!failed ? () => setExpanded(true) : undefined}
          onNaturalSize={(size) => {
            setNatural(size);
            if (size) setFailed(false);
          }}
          onLoadError={() => setFailed(true)}
        />
      </div>

      {editing ? (
        <ImageEditorDialog
          asset={{ projectId, relPath: file.name, mtime: file.mtime, width: natural?.width, height: natural?.height }}
          onClose={() => setEditing(false)}
          onSaved={async (asset) => {
            setEditing(false);
            await onFileSaved?.();
            onOpenFile?.(asset.relPath);
          }}
        />
      ) : null}

      {expanded ? (
        <ImageLightbox
          items={lightboxItems}
          index={lightboxIndex}
          onIndex={onStep ? (nextIndex) => {
            const target = lightboxNames[nextIndex];
            if (target && target !== file.name) onStep(target);
          } : undefined}
          onClose={() => setExpanded(false)}
          viewerOnly={viewerOnly}
          onFileSaved={async () => { await onFileSaved?.(); }}
          onSendToChat={({ item, prompt }) => sendImageItemToChat({ item, prompt, projectId })}
        />
      ) : null}
    </div>
  );
}
