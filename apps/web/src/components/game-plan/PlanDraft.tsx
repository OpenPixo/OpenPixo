import { useMemo, useState } from 'react';
import type { GamePlanDraft } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { projectRawUrl } from '../../providers/registry';
import { PlanDisclosure } from './PlanDisclosure';
import { PlanText, type PlanTextScope } from './PlanText';
import plans from './GamePlan.module.css';

/**
 * The plan that waits for the user's yes, on the whole height of the panel, with the picture they chose above it.
 * There is no game to show yet. In the chat the plan stood in a gap between the title and the approval, and every
 * maker who was watched read it through that gap (2026-12-31). The yes itself stays with the message box.
 */
export function PlanDraft({ draft, ...place }: { draft: GamePlanDraft } & PlanTextScope) {
  const t = useT();
  const { projectId, fileNames, resolvedDir, onOpenItem } = place;
  const scope = useMemo<PlanTextScope>(() => ({ projectId, fileNames, resolvedDir, onOpenItem }), [projectId, fileNames, resolvedDir, onOpenItem]);
  const [lost, setLost] = useState(false);
  // The AI often puts the picture into the plan itself, and it would stand there twice.
  const above = draft.picture && !new RegExp(`\\]\\(<?(?:\\./)?${draft.picture.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}[>)\\s]`, 'u').test(draft.text) ? draft.picture : null;
  return (
    // The keyboard scrolls it: nothing in it takes the focus.
    <div className={`${plans.scroll} ${plans.draft}`} data-testid="panel-plan-draft" tabIndex={0} role="region" aria-label={t('chat.gamePlan.title')}>
      <article className={plans.page}>
        {above && !lost ? <img className={plans.draftPicture} src={projectRawUrl(projectId, above)} alt={t('chat.gamePlan.target')} onError={() => setLost(true)} /> : null}
        <h2 className={plans.progress}>{draft.title ?? t('chat.gamePlan.title')}</h2>
        <PlanText text={draft.text} scope={scope} />
        {draft.notes ? <PlanDisclosure label={t('gamePlan.builderNotes')} testId="plan-draft-notes"><PlanText text={draft.notes} scope={scope} /></PlanDisclosure> : null}
      </article>
    </div>
  );
}
