import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Dialog } from '@openpixo/components';
import type { ProjectAsset } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { FOCUS_CHAT_COMPOSER_EVENT } from '../../runtime/chat/project-file-reference';
import { Icon } from '../Icon';
import { ImageEditorDialog } from '../image-editor/ImageEditorDialog';
import { ImageCanvas } from './ImageCanvas';
import type { Size } from './image-view';
import styles from './ImageLightbox.module.css';

export interface LightboxImageItem {
  /** Stable identity for keying the canvas (e.g. path or url). */
  key: string;
  src: string;
  title: string;
  alt?: string;
  sizeBytes?: number;
  /** Present when this image belongs to a project on disk. */
  projectId?: string;
  projectPath?: string;
  mtime?: number;
  downloadUrl?: string;
  downloadName?: string;
  /** Optional sprite animation metadata/renderer for the active item. */
  sprite?: {
    frameCount?: number;
    playing: boolean;
    onTogglePlay?: () => void;
    stage: ReactNode;
  };
}

export interface SendToChatRequest {
  item: LightboxImageItem;
  prompt: string;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function downloadFromUrl(url: string, name: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export interface ImageLightboxProps {
  items: readonly LightboxImageItem[];
  index: number;
  onIndex?: (index: number) => void;
  onClose: () => void;
  /** Optional theme override (e.g. `dark` when opened from the dark Generate page). */
  theme?: 'dark' | 'light';
  /** Test hook preserved for callers like chat's AssetGallery (`chat-asset-viewer`). */
  testId?: string;
  /** Read-only viewers hide Edit and Send-to-Chat mutations. */
  viewerOnly?: boolean;
  /** Open the current project file in the workspace panel. */
  onOpenFile?: (path: string) => void;
  /** Refresh project files after ImageEditorDialog writes a new PNG. */
  onFileSaved?: (asset: ProjectAsset) => Promise<void> | void;
  /**
   * Send the current image (and optional AI edit instruction) to the chat composer.
   * Return `true` if handed off (closes the lightbox), `false` to show an error.
   */
  onSendToChat?: (request: SendToChatRequest) => Promise<boolean> | boolean;
  /** Extra header controls (e.g., surface-specific buttons). */
  headerExtras?: ReactNode;
  /** Optional callback when the image reports its natural size. */
  onNaturalSize?: (size: Size | null) => void;
  /** Optional custom view-mode default for sprites ('sprite' | 'sheet'). */
  defaultSpriteView?: 'sprite' | 'sheet';
}

/**
 * Near-fullscreen shared image viewer modal wrapping `ImageCanvas`,
 * with stepping, sprite/sheet toggle, Edit, Download, Open in Files,
 * and a Send-to-Chat bar for AI image edits.
 */
export function ImageLightbox({
  items,
  index,
  onIndex,
  onClose,
  theme,
  testId = 'image-lightbox',
  viewerOnly = false,
  onOpenFile,
  onFileSaved,
  onSendToChat,
  headerExtras,
  onNaturalSize,
  defaultSpriteView = 'sheet',
}: ImageLightboxProps) {
  const t = useT();
  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const item = items[safeIndex];
  const many = items.length > 1 && Boolean(onIndex);

  const [naturalEntry, setNaturalEntry] = useState<{ key: string; size: Size } | null>(null);
  const natural = item && naturalEntry?.key === item.key ? naturalEntry.size : null;
  const [editing, setEditing] = useState(false);
  const [viewMode, setViewMode] = useState<'sheet' | 'sprite'>(defaultSpriteView);
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [afterCloseAction, setAfterCloseAction] = useState<(() => void) | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    setSendError(null);
    setViewMode(defaultSpriteView);
  }, [item?.key, defaultSpriteView]);

  const step = useCallback((direction: 'previous' | 'next') => {
    if (!many || !onIndex) return;
    const next = direction === 'next'
      ? (safeIndex + 1) % items.length
      : (safeIndex - 1 + items.length) % items.length;
    onIndex(next);
  }, [many, onIndex, safeIndex, items.length]);

  const itemKey = item?.key;
  const handleNaturalSize = useCallback((size: Size | null) => {
    setNaturalEntry(size && itemKey ? { key: itemKey, size } : null);
    onNaturalSize?.(size);
  }, [itemKey, onNaturalSize]);

  const closeWithAction = useCallback((action?: () => void) => {
    if (action) setAfterCloseAction(() => action);
    setOpen(false);
  }, []);

  if (!item) return null;

  const hasSprite = Boolean(item.sprite);
  const spriteActive = hasSprite && viewMode === 'sprite';
  const canEdit = !viewerOnly && Boolean(item.projectId && item.projectPath);
  const canOpenFile = Boolean(onOpenFile && item.projectPath);
  const canSend = !viewerOnly && Boolean(onSendToChat);

  async function handleSendSubmit(event: FormEvent) {
    event.preventDefault();
    if (!item || !onSendToChat || sending) return;
    setSending(true);
    setSendError(null);
    const trimmed = prompt.trim();
    try {
      const ok = await onSendToChat({ item, prompt: trimmed });
      if (ok) {
        setPrompt('');
        closeWithAction(() => {
          window.dispatchEvent(new Event(FOCUS_CHAT_COMPOSER_EVENT));
        });
      } else {
        setSendError(t('fileViewer.imageViewer.sendToChatFailed'));
      }
    } catch {
      setSendError(t('fileViewer.imageViewer.sendToChatFailed'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      onAfterClose={() => {
        if (!open) {
          const action = afterCloseAction;
          onClose();
          // Defer until after Dialog's unmount cleanup restores previous focus and releases the focus trap.
          if (action) window.setTimeout(action, 0);
        }
      }}
      includeChromeClassName={false}
      closeOnEscape={!editing && !sending}
      closeOnBackdrop={!editing && !sending}
      ariaLabel={item.alt || item.title}
      className={styles.panel}
      data-testid={testId}
      {...(theme ? { 'data-theme': theme } : {})}
    >
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          {/* First, so that the arrows stay under the pointer whatever the next file is called. */}
          {many ? (
            <span className={styles.stepper}>
              <Button
                variant="ghost"
                size="icon"
                className={styles.iconBtn}
                aria-label={t('chat.assets.prev')}
                title={t('fileViewer.imageViewer.previous')}
                onClick={() => step('previous')}
              >
                <Icon name="chevron-left" size={15} />
              </Button>
              <span className={styles.counter}>
                {t('chat.assets.position', { index: safeIndex + 1, total: items.length })}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className={styles.iconBtn}
                aria-label={t('chat.assets.next')}
                title={t('fileViewer.imageViewer.next')}
                onClick={() => step('next')}
              >
                <Icon name="chevron-right" size={15} />
              </Button>
            </span>
          ) : null}
          <h2 className={styles.title} title={item.projectPath ?? item.title}>
            {item.title}
          </h2>
          <span className={styles.meta}>
            {natural ? t('fileViewer.imageViewer.dimensions', { width: natural.width, height: natural.height }) : null}
            {typeof item.sizeBytes === 'number'
              ? `${natural ? ' · ' : ''}${humanSize(item.sizeBytes)}`
              : null}
            {item.sprite?.frameCount
              ? ` · ${t('chat.assets.frames', { count: item.sprite.frameCount })}`
              : null}
          </span>
        </div>

        <div className={styles.actions}>
          {hasSprite ? (
            <>
              <span className={styles.modeToggle} role="group" aria-label={t('fileViewer.imageViewer.tools')}>
                <button
                  type="button"
                  className={styles.modeBtn}
                  aria-pressed={viewMode === 'sprite'}
                  onClick={() => setViewMode('sprite')}
                >
                  {t('fileViewer.imageViewer.viewSprite')}
                </button>
                <button
                  type="button"
                  className={styles.modeBtn}
                  aria-pressed={viewMode === 'sheet'}
                  onClick={() => setViewMode('sheet')}
                >
                  {t('fileViewer.imageViewer.viewSheet')}
                </button>
              </span>
              {spriteActive && item.sprite?.onTogglePlay ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className={styles.actionBtn}
                  aria-pressed={item.sprite.playing}
                  onClick={item.sprite.onTogglePlay}
                >
                  <Icon name={item.sprite.playing ? 'pause' : 'play'} size={13} />
                  {t(item.sprite.playing ? 'chat.assets.pause' : 'chat.assets.play')}
                </Button>
              ) : null}
            </>
          ) : null}

          {headerExtras}

          {canEdit ? (
            <Button
              size="sm"
              variant="ghost"
              className={styles.actionBtn}
              data-testid="image-lightbox-edit"
              title={t('fileViewer.imageViewer.editTitle')}
              onClick={() => setEditing(true)}
            >
              <Icon name="crop" size={13} />
              {t('fileViewer.imageViewer.edit')}
            </Button>
          ) : null}

          <Button
            size="sm"
            variant="secondary"
            className={styles.actionBtn}
            onClick={() => downloadFromUrl(item.downloadUrl ?? item.src, item.downloadName ?? item.title)}
          >
            <Icon name="download" size={13} />
            {t('chat.assets.download')}
          </Button>

          {canOpenFile ? (
            <Button
              size="sm"
              variant="primary"
              className={styles.actionBtn}
              onClick={() => {
                const path = item.projectPath!;
                onOpenFile?.(path);
                onClose();
              }}
            >
              {t('chat.assets.openInFiles')}
            </Button>
          ) : null}

          <Button
            variant="ghost"
            size="icon"
            className={styles.iconBtn}
            aria-label={t('fileViewer.imageViewer.close')}
            title={t('fileViewer.imageViewer.close')}
            onClick={() => closeWithAction()}
          >
            <Icon name="close" size={16} />
          </Button>
        </div>
      </header>

      <div className={styles.stage}>
        <ImageCanvas
          key={item.key}
          src={item.src}
          alt={item.alt ?? item.title}
          globalShortcuts
          shortcutsDisabled={editing}
          onStep={many ? step : undefined}
          onNaturalSize={handleNaturalSize}
          customStage={item.sprite?.stage}
          customStageActive={spriteActive}
        />
      </div>

      {sendError ? (
        <p className={styles.sendError} role="alert">{sendError}</p>
      ) : null}

      {canSend ? (
        <form className={styles.sendBar} onSubmit={(event) => void handleSendSubmit(event)} data-testid="image-lightbox-send-form">
          <span className={styles.sendIcon} aria-hidden="true">
            <Icon name="sparkles" size={15} />
          </span>
          <input
            type="text"
            className={styles.sendInput}
            data-testid="image-lightbox-send-input"
            value={prompt}
            disabled={sending}
            placeholder={t('fileViewer.imageViewer.sendToChatPlaceholder')}
            aria-label={t('fileViewer.imageViewer.sendToChatPlaceholder')}
            onChange={(event) => {
              setPrompt(event.target.value);
              if (sendError) setSendError(null);
            }}
          />
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className={styles.sendButton}
            data-testid="image-lightbox-send-submit"
            disabled={sending}
            aria-busy={sending}
          >
            <Icon name="send" size={13} />
            {t(sending ? 'fileViewer.imageViewer.sendingToChat' : 'fileViewer.imageViewer.sendToChat')}
          </Button>
        </form>
      ) : null}

      {editing && item.projectId && item.projectPath ? (
        <ImageEditorDialog
          asset={{
            projectId: item.projectId,
            relPath: item.projectPath,
            mtime: item.mtime ?? Date.now(),
            width: natural?.width,
            height: natural?.height,
          }}
          onClose={() => setEditing(false)}
          onSaved={async (asset) => {
            setEditing(false);
            await onFileSaved?.(asset);
            if (onOpenFile) {
              onOpenFile(asset.relPath);
              onClose();
            }
          }}
        />
      ) : null}
    </Dialog>
  );
}
