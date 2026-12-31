import { useId, useRef, useState, type ChangeEvent, type DragEvent, type Ref } from 'react';
import { Button, Notice, Textarea } from '@openpixo/components';
import { DESIGN_FILE_ACCEPT, outsidePathsIn } from '@openpixo/contracts';
import { FilePlus, FileText, Folder, FolderPlus, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { dragCarriesFiles, droppedFiles } from '../library/file-transfer';
import {
  addPicked, addedItems, addedNames, describeRefused, pickedFile, referenceKind, type AddedItem, type PickedFile, type Refused, type StoredCounts,
} from './design-picks';
import type { WizardReference } from './wizard-state';
import styles from '../NewGameDialog.module.css';

/** What the user wants to make, in their words, with the design and pictures they already have. */
export function IdeaField({ value, onChange, references, onReferences, stored, initialRefused = [], limit, disabled, inputRef }: {
  value: string;
  onChange: (value: string) => void;
  references: readonly WizardReference[];
  onReferences: (references: WizardReference[]) => void;
  /** What the game already keeps, which shares the limits. */
  stored?: StoredCounts;
  /** Files attached before the popup opened that could not be taken, named like any other pick. */
  initialRefused?: readonly Refused[];
  /** The most characters to accept, for a dialog that has no first message to carry the rest. */
  limit?: number;
  disabled?: boolean;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  /** Files from the last pick that were not added, named in a notice until the next pick or a dismissal. */
  const [refused, setRefused] = useState<readonly Refused[]>(initialRefused);
  const [dragging, setDragging] = useState(false);
  // A dropped folder takes a moment to read, and more may be added meanwhile.
  const held = useRef(references);
  held.current = references;
  const notice = describeRefused(t, locale, refused);
  const items = addedItems(references);
  const outside = outsidePathsIn(value, addedNames(references))[0];
  // A path that ends like a file is one; anything else is most likely a folder.
  const outsideFile = outside !== undefined && /\.[a-z0-9]{1,8}$/iu.test(outside);
  const hintId = `${id}-hint`;
  const fullId = `${id}-full`;
  const full = limit !== undefined && value.length >= limit;

  function add(picked: readonly PickedFile[]) {
    if (!picked.length) return;
    const next = addPicked(held.current, picked, stored);
    setRefused(next.refused);
    if (next.references.length > held.current.length) onReferences(next.references);
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    add(files.map(pickedFile));
  }

  async function drop(event: DragEvent<HTMLDivElement>) {
    if (!dragCarriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (disabled) return;
    try { add(await droppedFiles(event.dataTransfer)); } catch { /* Nothing readable was dropped; the buttons are right here. */ }
  }

  function remove(item: AddedItem) {
    for (const reference of item.references) if (reference.url) URL.revokeObjectURL(reference.url);
    onReferences(references.filter(reference => !item.references.includes(reference)));
  }

  const removeButton = (item: AddedItem) => (
    <button type="button" className={item.kind === 'picture' ? styles.refRemove : styles.refChipRemove} disabled={disabled}
      aria-label={t('game.launcher.removeReference', { name: item.name })} onClick={() => remove(item)}>
      <X size={11} aria-hidden="true" />
    </button>
  );
  const pictures = items.filter(item => item.kind === 'picture');
  const named = items.filter(item => item.kind !== 'picture');
  const contents = (item: AddedItem) => {
    const documents = item.references.filter(reference => referenceKind(reference) === 'document').length;
    return t('game.launcher.folderFiles', { documents: String(documents), pictures: String(item.references.length - documents) });
  };

  return (
    <div
      className={`${styles.section}${dragging ? ` ${styles.ideaDrop}` : ''}`}
      data-testid="new-game-idea-section"
      onDragOver={event => {
        if (!dragCarriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={event => void drop(event)}
    >
      <div className={styles.fieldRowHead}>
        <label className={styles.label} htmlFor={`${id}-idea`}>{t('game.launcher.ideaLabel')}</label>
        <input ref={filesRef} type="file" accept={DESIGN_FILE_ACCEPT} multiple hidden data-testid="new-game-files" onChange={pick} />
        <input ref={folderRef} type="file" multiple hidden data-testid="new-game-folder" onChange={pick} {...{ webkitdirectory: '' }} />
        <div className={styles.refControls}>
          <span id={hintId} className={styles.refLimit} data-testid="new-game-files-hint">{t('game.launcher.filesHint')}</span>
          <button type="button" className={styles.refTrigger} disabled={disabled} aria-describedby={hintId} onClick={() => filesRef.current?.click()}>
            <FilePlus size={14} aria-hidden="true" />
            {t('game.launcher.addFiles')}
          </button>
          <button type="button" className={styles.refTrigger} disabled={disabled} aria-describedby={hintId} onClick={() => folderRef.current?.click()}>
            <FolderPlus size={14} aria-hidden="true" />
            {t('game.launcher.addFolder')}
          </button>
        </div>
      </div>
      <Textarea
        ref={inputRef}
        id={`${id}-idea`}
        data-testid="new-game-idea"
        className={styles.ideaTextarea}
        rows={3}
        maxLength={limit}
        value={value}
        placeholder={t('game.launcher.ideaPlaceholder')}
        disabled={disabled}
        aria-describedby={full ? fullId : undefined}
        onChange={event => onChange(event.target.value)}
      />
      {full ? <p id={fullId} className={styles.message} role="status">{t('game.setup.ideaFull', { max: String(limit) })}</p> : null}
      {outside ? (
        <Notice
          tone="info"
          className={styles.refNotice}
          data-testid="new-game-outside-path"
          action={(
            <Button size="sm" disabled={disabled} onClick={() => (outsideFile ? filesRef : folderRef).current?.click()}>
              {t(outsideFile ? 'game.launcher.addFiles' : 'game.launcher.addFolder')}
            </Button>
          )}
        >
          {t('game.launcher.outsidePath')}
        </Notice>
      ) : null}
      {named.length > 0 ? (
        <div className={styles.refThumbs}>
          {named.map(item => (
            <div key={item.key} className={styles.refChip} data-testid="new-game-added">
              {item.kind === 'folder' ? <Folder size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
              <span className={styles.refChipName} title={item.name}>{item.name}</span>
              {item.kind === 'folder' ? <span className={styles.refChipMeta}>{contents(item)}</span> : null}
              {removeButton(item)}
            </div>
          ))}
        </div>
      ) : null}
      {pictures.length > 0 ? (
        <div className={styles.refThumbs}>
          {pictures.map(item => (
            <div key={item.key} className={styles.refThumb}>
              <img src={item.references[0]!.url} alt={item.name} title={item.name} />
              {removeButton(item)}
            </div>
          ))}
        </div>
      ) : null}
      {notice.length ? (
        <Notice
          tone="warning"
          className={styles.refNotice}
          data-testid="new-game-references-skipped"
          action={(
            <Button variant="ghost" size="sm" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={() => setRefused([])}>
              <X size={12} aria-hidden="true" />
            </Button>
          )}
        >
          {notice.map(line => <span key={line} className={styles.refNoticeLine}>{line}</span>)}
        </Notice>
      ) : null}
    </div>
  );
}
