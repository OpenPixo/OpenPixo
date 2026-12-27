import { useId, useMemo, useRef, useState } from 'react';
import { Button, Dialog, DialogBody, DialogFooter, DialogTitle } from '@openpixo/components';
import { GAME_SETUP_LIMITS, parseGameProjectSetup, type GameProjectSetup, type GameProjectSetupResponse } from '@openpixo/contracts';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { GameDetailFields } from '../new-game/GameDetailFields';
import { IdeaField } from '../new-game/IdeaField';
import { LookPicker } from '../new-game/LookPicker';
import { ScopePicker } from '../new-game/ScopePicker';
import { AudienceFields, MoreSettings, NotesField, ScreenFields, ToggleRow } from '../new-game/SetupFields';
import { referenceKind } from '../new-game/design-picks';
import { saveGameSetup, uploadReferences } from '../new-game/game-setup-api';
import { useReleaseReferenceUrls } from '../new-game/reference-urls';
import { orderLooks } from '../new-game/style-order';
import {
  draftResolution, draftToSetup, markEdited, perspectiveDimension, referencePath, setupToDraft, suggestedLanguages,
  withSuggestedLanguages, withSuggestedSetup, type WizardDraft, type WizardReference,
} from '../new-game/wizard-state';
import { useArtStyles } from '../studio/useArtStyles';
import styles from '../NewGameDialog.module.css';

interface Props {
  projectId: string;
  setup: GameProjectSetup | null;
  /** Offered as the title when the setup has none yet. */
  projectName?: string;
  onClose: () => void;
  onSaved: (result: GameProjectSetupResponse) => void;
}

/**
 * The new-game popup's questions for a project that was made without them (from
 * the CLI, a plugin or an import). One screen, nothing required: whatever is
 * left open is settled in chat, and closing goes straight there. The project's
 * existing references are kept.
 */
export function GameSetupDialog({ projectId, setup, projectName, onClose, onSaved }: Props) {
  const { t, locale } = useI18n();
  const id = useId();
  const ideaRef = useRef<HTMLTextAreaElement>(null);
  const [ownDraft, setDraft] = useState<WizardDraft>(() => {
    const start = setupToDraft(setup);
    return { ...start, scope: start.scope || 'crafted', title: start.title || projectName?.slice(0, GAME_SETUP_LIMITS.title) || '' };
  });
  const { styles: installedLooks, loading, failed, retry } = useArtStyles(null);
  const draft = useMemo(() => withSuggestedSetup(
    setup?.release?.languages ? ownDraft : withSuggestedLanguages(ownDraft, suggestedLanguages(locale, false)), undefined, installedLooks,
  ), [ownDraft, setup, locale, installedLooks]);
  const looks = useMemo(() => orderLooks(installedLooks, {
    dimension: perspectiveDimension(draft.perspective), genre: draft.genre, perspective: draft.perspective, picked: draft.styleIds,
  }), [installedLooks, draft.perspective, draft.genre, draft.styleIds]);
  const [references, setReferences] = useState<WizardReference[]>([]);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [openRequest, setOpenRequest] = useState(0);
  /** Files in the game's folder that this setup lists: the saved ones, then any written by an earlier try. */
  const [stored, setStored] = useState<{ pictures: readonly string[]; documents: readonly string[] }>(
    () => ({ pictures: setup?.art?.references ?? [], documents: setup?.documents ?? [] }));
  useReleaseReferenceUrls(references);
  const busy = saving || closing;
  const update = (patch: Partial<WizardDraft>) => setDraft(current => markEdited(current, patch));

  /**
   * Nothing is written unless the setup can then be saved with it: the new
   * pictures must fit beside the stored ones and the setup must pass the same
   * check the daemon makes. A picture that fails is named, the rest is saved,
   * and the dialog stays open with only the failed pictures to try again.
   */
  async function save() {
    if (busy) return;
    setProblem(null);
    if (!draftResolution(draft)) {
      setProblem(t('game.wizard.problem.resolution'));
      setOpenRequest(count => count + 1);
      return;
    }
    setSaving(true);
    try {
      const pending = references;
      const pictures = pending.filter(reference => referenceKind(reference) === 'picture');
      if (stored.pictures.length + pictures.length > GAME_SETUP_LIMITS.references) {
        setProblem(t('game.setup.referencesFull', { count: String(GAME_SETUP_LIMITS.references) }));
        return;
      }
      const planned = pictures.map((reference, index) => referencePath(reference.file, stored.pictures.length + index));
      if (!parseGameProjectSetup(draftToSetup(draft, [...stored.pictures, ...planned], stored.documents)).ok) {
        setProblem(t('game.setup.saveFailed'));
        return;
      }
      const uploaded = pending.length ? await uploadReferences(projectId, pending, stored.pictures) : { paths: [], documents: [], failed: [] };
      const written = { pictures: [...stored.pictures, ...uploaded.paths], documents: [...stored.documents, ...uploaded.documents] };
      // Written files stay listed for the next try even if this save fails.
      setStored(written);
      const failedIds = new Set(uploaded.failed.map(reference => reference.id));
      setReferences(uploaded.failed);
      for (const reference of pending) if (reference.url && !failedIds.has(reference.id)) URL.revokeObjectURL(reference.url);
      const result = await saveGameSetup(projectId, draftToSetup(draft, written.pictures, written.documents));
      onSaved(result);
      if (uploaded.failed.length) {
        setProblem(t('game.setup.referencesFailed', { count: String(uploaded.failed.length) }));
        return;
      }
      setClosing(true);
    } catch {
      setProblem(t('game.setup.saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      ariaLabelledBy={`${id}-title`}
      open={!closing}
      onAfterClose={() => { if (closing) onClose(); }}
      onClose={onClose}
      initialFocusRef={ideaRef}
      className={styles.launcherDialog}
      layout="sectioned"
      closeOnEscape={!busy}
      closeOnBackdrop={false}
      as="form"
      onSubmit={event => { event.preventDefault(); void save(); }}
    >
      <div className={styles.launcherForm} data-testid="game-setup" aria-busy={saving}>
        <header className={styles.launcherHeader}>
          <div className={styles.launcherTitleGroup}>
            <DialogTitle id={`${id}-title`} className={styles.launcherTitle}>{t('game.setup.title')}</DialogTitle>
            <p className={styles.launcherSubtitle}>{t('game.setup.subtitle')}</p>
          </div>
          <Button variant="ghost" size="sm" className={styles.closeBtn} disabled={busy} aria-label={t('game.setup.skip')} title={t('game.setup.skip')}
            onClick={() => setClosing(true)}>
            <X size={16} aria-hidden="true" />
          </Button>
        </header>
        <DialogBody className={styles.launcherBody}>
          {problem ? <p className={styles.alert} role="alert">{problem}</p> : null}
          <IdeaField inputRef={ideaRef} value={draft.pitch} onChange={pitch => update({ pitch })} disabled={busy} limit={GAME_SETUP_LIMITS.pitch}
            references={references} onReferences={setReferences} stored={{ picture: stored.pictures.length, document: stored.documents.length }} />
          <LookPicker looks={looks} loading={loading} failed={failed} onRetry={retry} disabled={busy}
            picked={draft.styleIds} onPick={styleIds => update({ styleIds })}
            direction={draft.direction} onDirection={direction => update({ direction })} />
          <ScopePicker value={draft.scope || 'crafted'} onChange={scope => update({ scope })} disabled={busy} />
          <MoreSettings label={t('game.setup.more')} openRequest={openRequest} testId="game-setup-more">
            <div className={styles.optionalGrid}><GameDetailFields draft={draft} update={update} disabled={busy} /></div>
            <AudienceFields draft={draft} update={update} />
            <ScreenFields draft={draft} update={update} looks={installedLooks} />
            {draft.scope === 'long' ? (
              <ToggleRow checked={draft.steamLater} disabled={busy} onChange={steamLater => update({ steamLater })}
                title={t('game.wizard.steamLater')} hint={t('game.wizard.steamLaterHint')} />
            ) : null}
            <NotesField draft={draft} update={update} />
          </MoreSettings>
        </DialogBody>
        <DialogFooter className={styles.launcherFooter}>
          <div className={styles.footerLeft} />
          <div className={styles.footerActions}>
            <Button variant="ghost" disabled={busy} onClick={() => setClosing(true)}>{t('game.setup.skip')}</Button>
            <Button type="submit" variant="primary" disabled={busy} aria-busy={saving} data-testid="game-setup-save">
              {t(saving ? 'game.setup.saving' : 'game.setup.save')}
            </Button>
          </div>
        </DialogFooter>
      </div>
    </Dialog>
  );
}
