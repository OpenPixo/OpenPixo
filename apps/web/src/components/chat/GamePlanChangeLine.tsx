/**
 * The one thing the plan asks the user, above the composer: a stage to add or drop, a stage
 * that needs more pictures, or a plan file edited by hand. One at a time
 * (`planQuestion` picks it); the Plan view has all of them with everything that changes.
 * After the last yes it says what was done and what comes next. Nothing starts by itself: where the
 * AI is to go on, one press says so. That stays as long as something agreed for the stage the user is
 * trying is not in the game, also after a reload or a yes given on the Plan view.
 *
 * Only the user answers: `decide` goes through `requireUserApproval`, and nothing the AI
 * writes can press these buttons. `ChatPane` keeps the line closed during a run, when the
 * daemon takes no decision, and the other lines step back while it asks.
 *
 * Lives in `ChatPane`'s `composerNode` like `GamePlanBar`, so it is on the pane's
 * ResizeObserver list already. Always mounted so the collapse animates.
 */
import { useId, useMemo, useRef, useState } from 'react';
import { Button, VisuallyHidden } from '@openpixo/components';
import type { GamePlanView, GameStageView } from '@openpixo/contracts';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import type { PlanQuestion } from '../../runtime/chat/plan-question';
import { currentGameStage, hasAgreedWork } from '../../runtime/chat/next-stage';
import { planAfterYesText, planCanGoOn, planChangeText, planPicturesText } from '../game-plan/plan-text';
import type { GamePlanStore } from '../game-plan/useGamePlan';
import { usePlanActions } from '../game-plan/usePlanActions';
import styles from './GamePlanChangeLine.module.css';

type Change = GamePlanView['changes'][number];
/** The change the user said yes to, in the plan as it is since. `stage`: the one the button beside it goes on with. */
type Agreed = { kind: 'agreed'; change: Change; view: GamePlanView; stage: GameStageView | null };

const ANSWER_KEYS: Partial<Record<Change['kind'], { yes: keyof Dict; no: keyof Dict; said: keyof Dict }>> = {
  add: { yes: 'gamePlan.add.yes', no: 'gamePlan.add.no', said: 'gamePlan.add.said' },
  drop: { yes: 'gamePlan.drop.yes', no: 'gamePlan.drop.no', said: 'gamePlan.drop.said' },
  edit: { yes: 'gamePlan.edit.yes', no: 'gamePlan.edit.no', said: 'gamePlan.edit.said' },
};

function questionText(t: ReturnType<typeof useT>, change: Change): string {
  if (change.kind === 'add') return t('chat.planQuestion.add', { title: change.title });
  if (change.kind === 'drop') return t('chat.planQuestion.drop', { title: change.title });
  // The change may rename the stage: the user knows it by the name it has now.
  const title = change.before?.title ?? change.title;
  if (change.kind === 'edit' && change.pictures) return planPicturesText(t, 'chat.planQuestion', change.pictures, title);
  return planChangeText(t, { ...change, title });
}

function titleText(t: ReturnType<typeof useT>, says: PlanQuestion | Agreed): string {
  switch (says.kind) {
    case 'change': return questionText(t, says.change);
    case 'agreed': return t(ANSWER_KEYS[says.change.kind]!.said, { title: says.change.title });
    case 'file': return t(says.byAgent ? 'chat.planQuestion.repair' : says.readable ? 'gamePlan.file.changed' : 'gamePlan.file.unreadable');
  }
}

export function GamePlanChangeLine({ question, plan, quiet = false, onSeePlan, onGoOn }: {
  /** Null keeps the line closed, but for the words after a yes. */
  question: PlanQuestion | null;
  plan: Pick<GamePlanStore, 'decide' | 'view'>;
  /** A turn has started or the next stage is offered: the words after a yes are over. */
  quiet?: boolean;
  onSeePlan?: (() => void) | undefined;
  /** Says "go on" in the chat for the user. Left out while nothing can be sent. */
  onGoOn?: (() => Promise<void>) | undefined;
}) {
  const t = useT();
  const id = useId();
  const title = useRef<HTMLParagraphElement>(null);
  // Set with the press, and shown once the plan has the change: no moment with an empty line in between.
  const [agreed, setAgreed] = useState<string | null>(null);
  if (agreed && (quiet || (question && !(question.kind === 'change' && question.change.id === agreed)))) setAgreed(null);
  const canSend = onGoOn !== undefined;
  const says = useMemo<PlanQuestion | Agreed | null>(() => {
    const view = plan.view;
    if (question || !view) return question;
    const change = view.changes.find((item) => item.id === agreed && item.state === 'applied')
      ?? (!quiet && canSend && hasAgreedWork(view) ? view.changes.find((item) => item.work === 'build' && item.stageId === view.currentStageId && ANSWER_KEYS[item.kind]) : undefined);
    if (!change) return null;
    const stage = canSend && planCanGoOn(view, false) ? currentGameStage(view) : null;
    return { kind: 'agreed', change, view, stage: stage?.number ? stage : null };
  }, [question, agreed, plan.view, quiet, canSend]);
  const open = says !== null;
  const { saving, failed, done, act } = usePlanActions(title, open);
  // The last words stay in the line while it closes.
  const [shown, setShown] = useState(says);
  if (says && says !== shown) setShown(says);
  const change = shown?.kind === 'change' ? shown.change : null;
  const calm = change !== null || (shown?.kind === 'file' && shown.byAgent);
  const answers = change ? ANSWER_KEYS[change.kind] : null;
  const words = change?.request?.text.trim();
  const stage = shown?.kind === 'agreed' ? shown.stage : null;
  const [sending, setSending] = useState(false);

  async function goOn() {
    if (sending || !onGoOn) return;
    setSending(true);
    try {
      await onGoOn();
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div
        ref={(element) => { element?.toggleAttribute('inert', !open); }}
        className={`${styles.collapsible} accordion-collapsible${open ? ' open' : ''}`}
        aria-hidden={!open}
        data-testid="game-plan-change-line"
      >
        <div className="accordion-collapsible-inner">
          {/* Another question is another block, so a second Enter never answers it. */}
          <div key={change?.id ?? shown?.kind} className={styles.line} role="group" aria-labelledby={id}>
            <div className={styles.text}>
              <p ref={title} id={id} tabIndex={-1} className={styles.title}>
                {shown ? titleText(t, shown) : null}
                {shown?.kind === 'change' && shown.waiting > 1 ? (
                  <>{' '}<span className={styles.count}>{t('chat.planQuestion.count', { total: shown.waiting })}</span></>
                ) : null}
              </p>
              {failed ? <p className={styles.failed} role="alert">{t(failed)}</p>
                : words ? <p className={styles.quote} title={words}>{t('gamePlan.youSaid', { text: words })}</p>
                  : shown?.kind === 'agreed' ? <p className={styles.next}>{planAfterYesText(t, shown.view, shown.change.stageId, stage !== null)}</p> : null}
            </div>
            {shown?.kind === 'agreed' ? stage && (
              <div className={styles.actions}>
                {/* It comes up where the yes was: the second click of a double click is not for it. */}
                <Button size="sm" variant="primary" disabled={sending} data-testid="game-plan-change-go-on" onClick={(event) => { if (event.detail < 2) void goOn(); }}>
                  {t(stage.state === 'todo' ? 'chat.planQuestion.begin' : 'chat.planQuestion.goOn', { stage: stage.number! })}
                </Button>
              </div>
            ) : <div className={styles.actions}>
              {onSeePlan ? (
                <Button size="sm" variant={calm ? 'ghost' : 'secondary'} data-testid="game-plan-change-see" onClick={onSeePlan}>
                  {t('chat.planQuestion.see')}
                </Button>
              ) : null}
              {change && answers ? (
                <>
                  <Button size="sm" variant="ghost" disabled={saving} data-testid="game-plan-change-no"
                    onClick={() => { void act(() => plan.decide(change.id, 'take-back'), t('gamePlan.said.takenBack')); }}>
                    {t(answers.no)}
                  </Button>
                  <Button size="sm" variant="primary" disabled={saving} data-testid="game-plan-change-yes"
                    onClick={() => { setAgreed(change.id); void act(() => plan.decide(change.id, 'approve'), t(answers.said, { title: change.title })); }}>
                    {t(answers.yes)}
                  </Button>
                </>
              ) : null}
            </div>}
          </div>
        </div>
      </div>
      <VisuallyHidden role="status">{done ?? ''}</VisuallyHidden>
    </>
  );
}
