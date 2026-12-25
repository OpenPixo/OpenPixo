import { useId, useRef, useState, type ChangeEvent, type Ref } from 'react';
import { Button, Notice, Textarea } from '@openpixo/components';
import { GAME_SETUP_LIMITS } from '@openpixo/contracts';
import { ImagePlus, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { admitReferences, describeRefusedReferences, referencesFromFiles, type RefusedReference, type WizardReference } from './wizard-state';
import styles from '../NewGameDialog.module.css';

/** What the user wants to make, in their words, with pictures of what they mean. */
export function IdeaField({ value, onChange, references, onReferences, existingReferences = 0, initialRefused = [], limit, disabled, inputRef }: {
  value: string;
  onChange: (value: string) => void;
  references: readonly WizardReference[];
  onReferences: (references: WizardReference[]) => void;
  /** Pictures the game already keeps, which share the limit. */
  existingReferences?: number;
  /** Pictures attached before the popup opened that could not be taken, named like any other pick. */
  initialRefused?: readonly RefusedReference[];
  /** The most characters to accept, for a dialog that has no first message to carry the rest. */
  limit?: number;
  disabled?: boolean;
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  /** Pictures from the last pick that were not added, named in a notice until the next pick or a dismissal. */
  const [refused, setRefused] = useState<readonly RefusedReference[]>(initialRefused);
  const count = existingReferences + references.length;
  const max = GAME_SETUP_LIMITS.references;
  const notice = describeRefusedReferences(t, locale, refused);
  const limitId = `${id}-limit`;
  const fullId = `${id}-full`;
  const full = limit !== undefined && value.length >= limit;

  function add(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length) return;
    const admitted = admitReferences(files, Math.max(0, max - count));
    setRefused(admitted.refused);
    if (admitted.accepted.length) onReferences([...references, ...referencesFromFiles(admitted.accepted)]);
  }

  function remove(reference: WizardReference) {
    URL.revokeObjectURL(reference.url);
    onReferences(references.filter(item => item.id !== reference.id));
  }

  return (
    <div className={styles.section}>
      <div className={styles.fieldRowHead}>
        <label className={styles.label} htmlFor={`${id}-idea`}>{t('game.launcher.ideaLabel')}</label>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={add} />
        <div className={styles.refControls}>
          <span id={limitId} className={styles.refLimit} data-testid="new-game-reference-limit">
            {count
              ? t('game.launcher.referenceCount', { count: String(count), max: String(max) })
              : t('game.launcher.referenceLimit', { max: String(max) })}
          </span>
          <button
            type="button"
            className={styles.refTrigger}
            disabled={disabled || count >= max}
            aria-describedby={limitId}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus size={14} aria-hidden="true" />
            {t('game.launcher.addReference')}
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
      {references.length > 0 ? (
        <div className={styles.refThumbs}>
          {references.map(reference => (
            <div key={reference.id} className={styles.refThumb}>
              <img src={reference.url} alt={reference.file.name} />
              <button type="button" className={styles.refRemove} disabled={disabled} aria-label={t('game.launcher.removeReference')} onClick={() => remove(reference)}>
                <X size={11} aria-hidden="true" />
              </button>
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
