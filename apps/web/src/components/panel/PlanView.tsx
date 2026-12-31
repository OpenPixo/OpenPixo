import { useId, useMemo, useRef, useState } from 'react';
import { Button, VisuallyHidden } from '@openpixo/components';
import { GAME_PLAN_FILE } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { startsNextStage } from '../../runtime/chat/next-stage';
import { planFileNeedsUser } from '../../runtime/chat/plan-question';
import type { ProjectFile } from '../../types';
import { PlanChanges } from '../game-plan/PlanChanges';
import { PlanDisclosure } from '../game-plan/PlanDisclosure';
import { PlanFileNotice } from '../game-plan/PlanFileNotice';
import { PlanStages } from '../game-plan/PlanStages';
import { currentStageText, planCanGoOn, planIsFinished, planNextStep, planProgressText } from '../game-plan/plan-text';
import { PlanText, type PlanTextScope } from '../game-plan/PlanText';
import type { GamePlanStore } from '../game-plan/useGamePlan';
import { usePlanActions, type PlanLock } from '../game-plan/usePlanActions';
import { ShareButton, ShareDialog, useShareAvailable } from '../game/ShareDialog';
import plans from '../game-plan/GamePlan.module.css';
import toolbar from './ViewToolbar.module.css';

export interface PlanViewProps {
  projectId: string;
  /** The root is hidden: another view is shown, or a file is open on 计划. */
  hidden: boolean;
  /** The project's plan and the user's three actions (`useGamePlan`). */
  plan: GamePlanStore;
  /** A turn of this project is under way, in any of its conversations. */
  running: boolean;
  viewerOnly?: boolean;
  files?: readonly ProjectFile[];
  resolvedDir?: string | null;
  /** Push a file of the project onto 计划's stack. */
  onOpenItem?: (item: string) => void;
  /** Says "go on" in the chat for the user. `newStage`: that starts a stage, which gets a conversation of its own. */
  onGoOn?: ((newStage: boolean) => void | Promise<void>) | undefined;
  /** Sends a message the app wrote in the chat for the user. */
  onAsk?: ((message: string) => void | Promise<void>) | undefined;
  /** Goes up when the chat asks to see the current stage's screens. */
  screensRequest?: number;
  /** Starts the game at one of its screens, in the game view. */
  onStartAt?: ((point: { name: string; opensAt: string }) => void) | undefined;
  /** Runs the game from its start, in the game view. */
  onPlay?: (() => void) | undefined;
  projectName?: string | undefined;
  onOpenAccount?: (() => void) | undefined;
}

/**
 * 计划 view root: the approved plan as a page to read. How far the game is and what comes
 * next, the stages, the changes with the message each came from, and what only the user
 * decides. The daemon keeps all of it (`GamePlanView`); nothing here is worked out twice.
 */
export function PlanView({ projectId, hidden, plan, running, viewerOnly = false, files = EMPTY_FILES, resolvedDir, onOpenItem, onGoOn, onAsk, screensRequest = 0, onStartAt, onPlay, projectName, onOpenAccount }: PlanViewProps) {
  const t = useT();
  const nextId = useId();
  const [sending, setSending] = useState(false);
  const { view } = plan;
  const heading = useRef<HTMLHeadingElement>(null);
  const { saving, failed, done, act } = usePlanActions(heading, running);
  const fileNames = useMemo(() => new Set(files.map((file) => file.name)), [files]);
  const finished = view !== null && planIsFinished(view, running);
  const canShare = useShareAvailable(projectId, finished && !hidden && !viewerOnly, 0);
  const [sharing, setSharing] = useState(false);
  const scope = useMemo<PlanTextScope>(() => ({ projectId, fileNames, resolvedDir: resolvedDir ?? null, onOpenItem }), [projectId, fileNames, resolvedDir, onOpenItem]);

  if (!view) return <div className={toolbar.view} hidden={hidden} data-testid="panel-plan-view" aria-busy="true" />;

  const lock: PlanLock = running
    ? { disabled: true, title: t('gamePlan.next.running'), 'aria-describedby': nextId }
    // Until the plan is read again after a turn, a yes would go to something the user has not seen.
    : { disabled: saving || plan.behind };
  const fileFirst = planFileNeedsUser(view, running);
  const now = currentStageText(t, view, running);
  const shared = { view, plan, act, lock, scope, viewerOnly };
  const hasFile = fileNames.has(GAME_PLAN_FILE);

  /** One message at a time, however often the user clicks. */
  async function say(send: () => void | Promise<void>) {
    if (sending) return;
    setSending(true);
    try {
      await send();
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={toolbar.view} hidden={hidden} data-testid="panel-plan-view">
      <div className={plans.scroll} data-plan-scroll>
        <div className={plans.page}>
          <header className={plans.head}>
            <h2 ref={heading} tabIndex={-1} className={plans.progress} data-testid="game-plan-progress">{finished ? t('gamePlan.finished') : planProgressText(t, view)}</h2>
            {now ? <p className={plans.now} data-testid="game-plan-now">{now}</p> : null}
            {finished && (onPlay || canShare) ? (
              <div className={plans.finished}>
                {onPlay ? <Button size="sm" variant="primary" data-testid="game-plan-play" onClick={onPlay}>{t('gamePlan.play')}</Button> : null}
                {canShare ? <ShareButton onClick={() => setSharing(true)} /> : null}
              </div>
            ) : null}
            {/* The next step is the user's: a viewer cannot chat or decide. */}
            {viewerOnly ? null : <p id={nextId} className={plans.next} data-testid="game-plan-next">{planNextStep(t, view, running)}</p>}
            {onGoOn && !viewerOnly && planCanGoOn(view, running) ? (
              <Button size="sm" variant="primary" className={plans.goOn} disabled={sending || plan.behind} aria-describedby={nextId} data-testid="game-plan-go-on" onClick={() => { void say(() => onGoOn(startsNextStage(view))); }}>
                {t('gamePlan.goOn')}
              </Button>
            ) : null}
            {view.fromChats && !viewerOnly ? <p className={plans.quiet} data-testid="game-plan-from-chats">{t('gamePlan.fromChats')}</p> : null}
          </header>
          {fileFirst ? <PlanFileNotice {...shared} /> : null}
          {view.about.trim() ? (
            <PlanDisclosure label={t('gamePlan.about')} testId="game-plan-about"><PlanText text={view.about} scope={scope} /></PlanDisclosure>
          ) : null}
          {/* One filled button on the page: what to do about the file comes before the first change. */}
          <PlanStages {...shared} running={running} onStartAt={onStartAt} screensRequest={screensRequest} onAsk={onAsk ? (message) => { void say(() => onAsk(message)); } : undefined} primaryChangeId={fileFirst ? null : view.stages.find((stage) => stage.waiting)?.waiting?.changeId ?? null} />
          {view.rest.trim() ? (
            <PlanDisclosure label={t('gamePlan.rest')} testId="game-plan-rest"><PlanText text={view.rest} scope={scope} /></PlanDisclosure>
          ) : null}
          <PlanChanges {...shared} />
          {view.file.status === 'missing' && !running ? (
            <p className={`${plans.quiet} ${plans.foot}`} data-testid="game-plan-file-missing">{t('gamePlan.file.missing', { file: GAME_PLAN_FILE })}</p>
          ) : hasFile && onOpenItem ? (
            <Button size="sm" variant="ghost" className={plans.openFile} title={GAME_PLAN_FILE} data-testid="game-plan-open-file" onClick={() => onOpenItem(GAME_PLAN_FILE)}>
              {t('gamePlan.openFile')}
            </Button>
          ) : null}
        </div>
      </div>
      {canShare ? <ShareDialog projectId={projectId} {...(projectName ? { projectName } : {})} open={sharing} onClose={() => setSharing(false)} {...(onOpenAccount ? { onOpenAccount } : {})} /> : null}
      {failed ? <p className={plans.failed} role="alert">{t(failed)}</p> : null}
      <VisuallyHidden role="status">{done ?? ''}</VisuallyHidden>
    </div>
  );
}

const EMPTY_FILES: readonly ProjectFile[] = [];
