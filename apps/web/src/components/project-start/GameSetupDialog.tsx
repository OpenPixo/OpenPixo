import { useState } from 'react';
import { GAME_SETUP_LIMITS, parseGameProjectSetup, type GameProjectSetup, type GameProjectSetupResponse } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { GameSetupWizard } from '../new-game/GameSetupWizard';
import { saveGameSetup, uploadReferences } from '../new-game/game-setup-api';
import { useReleaseReferenceUrls } from '../new-game/reference-urls';
import { draftToSetup, furthestReachableStep, referencePath, setupToDraft, wizardSteps, type WizardDraft, type WizardReference, type WizardStepId } from '../new-game/wizard-state';
import styles from './GameSetupDialog.module.css';

const EDIT_STEPS = wizardSteps('edit');

interface Props {
  projectId: string;
  setup: GameProjectSetup | null;
  /** Offered as the title when the setup has none yet. */
  projectName?: string;
  onClose: () => void;
  onSaved: (result: GameProjectSetupResponse) => void;
}

/**
 * The new-game wizard's setup steps for a project that was imported or made
 * from the CLI. It opens on the first unfinished step and keeps the
 * project's existing references.
 */
export function GameSetupDialog({ projectId, setup, projectName, onClose, onSaved }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<WizardDraft>(() => {
    const start = setupToDraft(setup);
    return start.title || !projectName ? start : { ...start, title: projectName };
  });
  const [step, setStep] = useState<WizardStepId>(() => EDIT_STEPS[furthestReachableStep(setupToDraft(setup), { mode: 'edit' }, EDIT_STEPS)]!);
  const [references, setReferences] = useState<WizardReference[]>([]);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** References in the game's folder that this setup lists: the saved ones, then any written by an earlier try. */
  const [stored, setStored] = useState<readonly string[]>(() => setup?.art?.references ?? []);
  useReleaseReferenceUrls(references);

  /**
   * Nothing is written unless the setup can then be saved with it: the new
   * pictures must fit beside the stored ones and the setup must pass the same
   * check the daemon makes. A picture that fails is named, the rest is saved,
   * and the dialog stays open with only the failed pictures to try again.
   */
  async function save() {
    setSaving(true);
    setProblem(null);
    try {
      const pending = references;
      if (stored.length + pending.length > GAME_SETUP_LIMITS.references) {
        setProblem(t('game.setup.referencesFull', { count: String(GAME_SETUP_LIMITS.references) }));
        return;
      }
      const planned = pending.map((reference, index) => referencePath(reference.file, stored.length + index));
      if (!parseGameProjectSetup(draftToSetup(draft, [...stored, ...planned])).ok) {
        setProblem(t('game.setup.saveFailed'));
        return;
      }
      const uploaded = pending.length ? await uploadReferences(projectId, pending, stored) : { paths: [], failed: [] };
      const written = [...stored, ...uploaded.paths];
      // Written files stay listed for the next try even if this save fails.
      setStored(written);
      const failedIds = new Set(uploaded.failed.map(reference => reference.id));
      setReferences(uploaded.failed);
      for (const reference of pending) if (!failedIds.has(reference.id)) URL.revokeObjectURL(reference.url);
      const result = await saveGameSetup(projectId, draftToSetup(draft, written));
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
    <GameSetupWizard
      title={t('game.setup.title')}
      context={{ mode: 'edit' }}
      steps={EDIT_STEPS}
      draft={draft}
      onDraftChange={setDraft}
      step={step}
      onStepChange={setStep}
      references={references}
      onReferencesChange={setReferences}
      summary={{ extraReferences: stored.length }}
      finishLabel={t('game.setup.save')}
      finishBusyLabel={t('game.setup.saving')}
      busy={saving || closing}
      error={problem ? <p className={styles.error} role="alert">{problem}</p> : null}
      onFinish={() => void save()}
      closing={closing}
      onRequestClose={() => setClosing(true)}
      onClosed={onClose}
    />
  );
}
