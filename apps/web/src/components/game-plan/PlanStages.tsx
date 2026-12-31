import { useEffect, useId, useRef, useState } from 'react';
import { Button, VisuallyHidden } from '@openpixo/components';
import { gameStageGaps, gameStageTextWithoutScreens, type GamePlanChange, type GamePlanView, type GameStageView } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { chatImageSrc } from '../../runtime/chat/chat-image-src';
import { Icon } from '../Icon';
import { PlanCollapse } from './PlanDisclosure';
import { PlanQuote } from './PlanDifference';
import { planPicturesText, planScreenText, STAGE_MISSING_KEYS, STAGE_STATE_KEYS } from './plan-text';
import { PlanText, type PlanTextScope } from './PlanText';
import type { GamePlanStore } from './useGamePlan';
import type { PlanAct, PlanLock } from './usePlanActions';
import styles from './GamePlan.module.css';

interface StagesProps {
  view: GamePlanView;
  plan: Pick<GamePlanStore, 'decide' | 'mark'>;
  act: PlanAct;
  lock: PlanLock;
  scope: PlanTextScope;
  viewerOnly: boolean;
  running: boolean;
  /** The change whose yes is the page's one filled button. */
  primaryChangeId: string | null;
  /** Sends the AI a message the app wrote, on the user's click. */
  onAsk?: ((message: string) => void) | undefined;
  /** Goes up when the user asks to see the current stage's screens. */
  screensRequest?: number;
  /** Starts the game at one of its screens. */
  onStartAt?: ((point: { name: string; opensAt: string }) => void) | undefined;
}

/** The changes whose words stand right above them, at the waiting stage before: one message can ask for several. */
function saidAbove(view: GamePlanView): ReadonlySet<string> {
  const waiting = view.stages.flatMap((stage) => view.changes.filter((change) => change.id === stage.waiting?.changeId));
  return new Set(waiting.filter((change, i) => i > 0 && change.request?.text === waiting[i - 1]!.request?.text).map((change) => change.id));
}

/** The stages in order: the current one open, the others a line each. */
export function PlanStages({ view, ...rest }: StagesProps) {
  const t = useT();
  const above = saidAbove(view);
  return (
    <ol className={styles.stages} aria-label={t('gamePlan.stages')}>
      {view.stages.map((stage) => (
        <PlanStage key={stage.id} stage={stage} view={view} current={stage.id === view.currentStageId} quoted={above.has(stage.waiting?.changeId ?? '')} {...rest} />
      ))}
    </ol>
  );
}

function PlanStage({ stage, view, current, quoted, plan, act, lock, scope, viewerOnly, running, primaryChangeId, onAsk, screensRequest = 0, onStartAt }: StagesProps & { stage: GameStageView; current: boolean; quoted: boolean }) {
  const t = useT();
  const id = useId();
  const change = stage.waiting ? view.changes.find((item) => item.id === stage.waiting!.changeId) ?? null : null;
  // A stage that is only asked for has its text in sight: that is what the user says yes to.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? (current || change?.kind === 'add');
  // A stage can be left behind half done when the user went on. The daemon finishes none that lacks its note.
  const canMark = !viewerOnly && stage.number !== null && (current || stage.state !== 'todo') && !stage.missing.includes('built-note');
  const finish = stage.state !== 'done';
  const state = t(stage.waiting ? 'gamePlan.change.waiting'
    : current && stage.state === 'todo' ? 'gamePlan.state.next'
      : stage.state === 'doing' && !(running && current) ? 'gamePlan.state.paused' : STAGE_STATE_KEYS[stage.state]);
  const text = stage.screens.length ? gameStageTextWithoutScreens(stage.text, stage.screens) : stage.text.trim();
  const built = gameStageTextWithoutScreens(stage.built ?? '', stage.screens);
  // While a stage is being built its lines are from before, or half done.
  const gaps = stage.state === 'ready' || stage.state === 'done' ? gameStageGaps(stage) : [];
  // What is missing comes first, the biggest gap at the top.
  const screens = [...gaps, ...stage.screens.filter((screen) => !gaps.some((gap) => gap === screen))];
  const screensBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!screensRequest || !current) return;
    setChosen(null);
    const box = screensBox.current, page = box?.closest('[data-plan-scroll]');
    // Not `scrollIntoView`: that can also move the panes around the page.
    if (box && page) page.scrollTop += box.getBoundingClientRect().top - page.getBoundingClientRect().top - 16;
  }, [screensRequest, current]);
  const stateShown = Boolean(stage.waiting) || current || stage.state === 'ready' || stage.state === 'doing';

  return (
    <li className={styles.stage} data-testid="game-plan-stage" data-current={current || undefined} data-state={stage.state}>
      <h3 className={styles.stageHead}>
        <button type="button" className={styles.stageRow} aria-expanded={open} aria-controls={id} onClick={() => setChosen(!open)}>
          <span className={styles.mark} data-state={stage.number === null ? 'new' : stage.state} aria-hidden="true">
            {stage.number === null ? <Icon name="plus" size={14} /> : stage.state === 'done' ? <Icon name="check" size={16} /> : stage.number}
          </span>
          {/* The space keeps the title and its state apart in the button's name. */}
          <span className={styles.stageTitle}>{stage.title}</span>{' '}
          {stateShown
            ? <span className={styles.stageState} data-waiting={stage.waiting ? true : undefined}>{state}</span>
            : <VisuallyHidden>{state}</VisuallyHidden>}
        </button>
      </h3>
      <PlanCollapse id={id} open={open}>
        <div className={styles.stageBody}>
          {/* The number of pictures is one of the lines of the text. */}
          {text ? <PlanText text={text} scope={scope} /> : <p className={styles.quiet}>{t('gamePlan.noText')}</p>}
          {built ? (
            <>
              <p className={styles.label}>{t('gamePlan.builtTitle')}</p>
              <PlanText text={built} scope={scope} />
            </>
          ) : null}
          {stage.screens.length ? (
            <div ref={screensBox} data-testid="game-plan-screens">
              <p className={styles.label}>{t('gamePlan.screens')}</p>
              <ul className={styles.screens}>
                {screens.map((screen) => (
                  <li key={`${screen.name} ${screen.target}`} data-check={screen.check}>
                    {screen.check === 'no-picture' ? null : <PlanScreenPicture name={screen.name} target={screen.target} scope={scope} />}
                    <span>{screen.name}</span>
                    {screen.opensAt && onStartAt ? <Button size="sm" variant="secondary" className={styles.startHere} aria-label={t('gamePlan.screen.startAt', { name: screen.name })} onClick={() => onStartAt({ name: screen.name, opensAt: screen.opensAt! })}>{t('panel.game.startHere')}</Button> : null}
                    {/* What is still open is only news once the stage was begun. */}
                    {stage.state !== 'todo' ? <>{' '}<span className={styles.quiet}>{planScreenText(t, screen)}</span></> : null}
                    {stage.state !== 'todo' && screen.lacks ? <>{' '}<span className={styles.lacks}>{t(screen.lacksOld ? 'gamePlan.screen.lacksOld' : 'gamePlan.screen.lacks', { list: screen.lacks })}</span></> : null}
                  </li>
                ))}
              </ul>
              {gaps.length && onAsk && !viewerOnly ? (
                <Button {...lock} size="sm" variant="secondary" className={styles.stageAction} data-testid="game-plan-ask-lacks" onClick={() => onAsk(t('chat.nextStage.askLacks', { stage: stage.number! }))}>
                  {t('chat.nextStage.makeLacks')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {stage.missing.length ? (
            <div className={styles.missing}>
              <p>{t('gamePlan.missing.lead')}</p>
              <ul>{stage.missing.map((item) => <li key={item}>{t(STAGE_MISSING_KEYS[item])}</li>)}</ul>
            </div>
          ) : null}
          {current && view.checkedByUser ? <p className={styles.quiet}>{t('gamePlan.checkedByUser')}</p> : null}
          {canMark ? (
            <Button
              {...lock}
              size="sm"
              variant={stage.state === 'ready' ? 'secondary' : 'ghost'}
              className={stage.state === 'ready' ? styles.stageAction : `${styles.stageAction} ${styles.quietAction}`}
              data-testid="game-plan-mark"
              onClick={() => {
                void act(() => plan.mark(stage.id, finish), t(finish ? 'gamePlan.said.finished' : 'gamePlan.said.reopened', { title: stage.title }));
              }}
            >
              {t(finish ? 'gamePlan.markFinished' : 'gamePlan.openAgain')}
            </Button>
          ) : null}
        </div>
      </PlanCollapse>
      {change ? (
        <PlanDecision change={change} stage={stage} plan={plan} act={act} lock={lock} scope={scope} viewerOnly={viewerOnly} primary={change.id === primaryChangeId} quoted={quoted} />
      ) : null}
    </li>
  );
}

/** The picture a screen is built after. Its name stands under it. */
function PlanScreenPicture({ name, target, scope }: { name: string; target: string; scope: PlanTextScope }) {
  const t = useT();
  const [gone, setGone] = useState(false);
  const src = chatImageSrc(target, { projectId: scope.projectId, projectFileNames: scope.fileNames, projectResolvedDir: scope.resolvedDir });
  if (!src || gone) return null;
  const picture = <img src={src} alt="" loading="lazy" onError={() => setGone(true)} />;
  return scope.onOpenItem
    ? <button type="button" className={styles.screenPicture} aria-label={t('chat.assets.open', { name })} onClick={() => scope.onOpenItem?.(target)}>{picture}</button>
    : <span className={styles.screenPicture}>{picture}</span>;
}

const DECISION_KEYS = {
  add: { title: 'gamePlan.add.title', yes: 'gamePlan.add.yes', no: 'gamePlan.add.no', said: 'gamePlan.add.said' },
  drop: { title: 'gamePlan.drop.title', yes: 'gamePlan.drop.yes', no: 'gamePlan.drop.no', said: 'gamePlan.drop.said' },
  edit: { title: 'gamePlan.kind.edit', yes: 'gamePlan.edit.yes', no: 'gamePlan.edit.no', said: 'gamePlan.edit.said' },
} as const;

/** A change that waits for the user's yes, decided at the stage it is about. */
function PlanDecision({ change, stage, plan, act, lock, scope, viewerOnly, primary, quoted }: Omit<StagesProps, 'view' | 'running' | 'primaryChangeId' | 'onAsk' | 'screensRequest' | 'onStartAt'> & {
  change: GamePlanChange;
  stage: GameStageView;
  primary: boolean;
  quoted: boolean;
}) {
  const t = useT();
  const titleId = useId();
  if (change.kind !== 'add' && change.kind !== 'drop' && change.kind !== 'edit') return null;
  const keys = DECISION_KEYS[change.kind];
  return (
    <div className={styles.decision} role="group" aria-labelledby={titleId} data-testid="game-plan-decision">
      <p id={titleId} className={styles.decisionTitle}>{change.pictures ? planPicturesText(t, 'gamePlan.edit', change.pictures) : t(keys.title, { title: change.title })}</p>
      {change.kind === 'edit' && change.after ? (
        <>
          <p className={styles.label}>{t('gamePlan.after')}</p>
          {change.after.title && change.after.title !== stage.title ? <p className={styles.newName}>{change.after.title}</p> : null}
          <PlanText text={change.after.text} scope={scope} />
        </>
      ) : null}
      {quoted ? null : <PlanQuote text={change.request?.text} />}
      {viewerOnly ? null : (
        <div className={styles.actions}>
          <Button {...lock} size="sm" variant={primary ? 'primary' : 'secondary'} data-testid="game-plan-yes"
            onClick={() => { void act(() => plan.decide(change.id, 'approve'), t(keys.said, { title: change.title })); }}>
            {t(keys.yes)}
          </Button>
          <Button {...lock} size="sm" variant="ghost" data-testid="game-plan-no"
            onClick={() => { void act(() => plan.decide(change.id, 'take-back'), t('gamePlan.said.takenBack')); }}>
            {t(keys.no)}
          </Button>
        </div>
      )}
    </div>
  );
}
