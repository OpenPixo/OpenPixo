/**
 * Offer to build a new game's next stage in a fresh conversation. A build
 * conversation carries planning and art iteration (160-230k tokens by the later
 * stages) into every request; a fresh one of the same project gets only the
 * approved plan and the project notes, which the daemon already sends.
 *
 * Shown under a finished reply when a next stage waits (`nextStageOffer`); the click asks
 * the daemon to open the conversation and sends its first message there, which names the stage.
 * While a check is missing the line says which, and one more button has the agent do it. It also
 * names what the screen with the biggest gap still lacks beside its picture, and what the plan promises
 * that no play test has seen, before the user leaves the stage behind. The Plan page has every screen.
 * Under the reply that finished the last stage it says only that.
 * Lives in `ChatPane`'s `composerNode` like `GamePlanBar`, so it is on the pane's
 * ResizeObserver list already. Always mounted so the collapse animates.
 */
import { useEffect, useRef, useState } from 'react';
import { fetchStageReview } from '../../state/game-plan';
import { Button } from '@openpixo/components';
import { gameStageGaps, type GameFirstScreenReview, type GamePlanState, type GamePlanView, type GameStageReview } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { firstScreenChangedText } from '../game/first-screen-text';
import { currentGameStage, endsLastStage, firstLacks, nextStageOffer, planStageReview } from '../../runtime/chat/next-stage';
import styles from './NextStageLine.module.css';

/** How many moments a line names. Our own message to the agent has them all. */
const NAMED_MOMENTS = 3;

export function NextStageLine({
  plan,
  view = null,
  latestReply,
  projectId,
  conversationId,
  messageId,
  streaming,
  viewerOnly,
  unseen = [],
  onStart,
  onStartHere,
  onAsk,
  onSeeLacks,
}: {
  plan: GamePlanState | null | undefined;
  /** How far each stage is. Null for a plan without numbered stages, where the reply says it. */
  view?: GamePlanView | null | undefined;
  latestReply: string;
  projectId: string | null | undefined;
  conversationId: string | null | undefined;
  messageId: string | undefined;
  streaming: boolean;
  viewerOnly?: boolean | undefined;
  /** What the plan promises for this stage and no play test has seen (`useUnseenMoments`). */
  unseen?: readonly string[] | undefined;
  onStart?: (() => Promise<boolean>) | undefined;
  /** Builds the stage in this chat instead. For a chat that has built none: it is short, and holds the talk about this stage. */
  onStartHere?: ((message: string) => void | Promise<void>) | undefined;
  /** Sends the agent a message the app wrote, on the user's click. */
  onAsk?: ((message: string) => void | Promise<void>) | undefined;
  /** Opens the Plan page at the stage's screens, each with what it lacks. */
  onSeeLacks?: (() => void) | undefined;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const offer = onStart && !viewerOnly ? nextStageOffer(plan, latestReply, view) : null;
  // The plan already knows; only which screen went stale has to be asked for.
  const known = view ? planStageReview(view) : null;
  const stage = view && known === 'ready' ? currentGameStage(view) : null;
  const gaps = stage?.state === 'ready' ? gameStageGaps(stage) : [], lacks = gaps.length > 0;
  const untried = stage?.state === 'ready' ? unseen : [], incomplete = lacks || untried.length > 0;
  const ended = !offer && !viewerOnly && incomplete && endsLastStage(plan, latestReply, view);
  const open = (Boolean(offer) || ended) && !streaming;
  // It closes with the stage it offered. A made-up one stood there before: "start stage 1" beside a stage 1 that was built.
  const offered = useRef(offer);
  if (offer || ended) offered.current = offer;
  const shown = offered.current;
  const [evidence, setEvidence] = useState<{ id: string; text: string; status: GameStageReview | 'missing'; firstScreen?: GameFirstScreenReview }>();
  const current = evidence && evidence.id === messageId && evidence.text === latestReply ? evidence : null;
  const status = known ?? current?.status ?? null;
  const asks = open && (known === null || known === 'needs-comparison');
  /** Counts "check again", which reads the review once more. */
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    setEvidence(undefined);
    setFailed(false);
    if (!asks || !projectId || !conversationId || !messageId) return;
    const abort = new AbortController();
    const report = (value: GameStageReview | 'missing', firstScreen?: GameFirstScreenReview) => {
      if (!abort.signal.aborted) setEvidence({ id: messageId, text: latestReply, status: value, ...(firstScreen ? { firstScreen } : {}) });
    };
    void fetchStageReview(projectId, conversationId, abort.signal)
      .then(review => review?.messageId === messageId ? report(review.status, review.firstScreen) : report('missing'), () => report('missing'));
    return () => abort.abort();
  }, [asks, projectId, conversationId, messageId, latestReply, checks]);

  // What is still to do has to be read in full; the usual hint may be cut short.
  const blocked = status !== null && status !== 'ready';
  // A stale first-screen proof says which screen and what changed, so the user knows what to ask the agent for.
  const stale = status === 'needs-comparison' && current?.firstScreen?.status === 'stale' ? current.firstScreen : null;
  const staleWords = stale ? { screen: stale.screen ? t('chat.nextStage.screenName', { screen: stale.screen }) : '', changed: firstScreenChangedText(t, stale.changed) } : undefined;
  const first = lacks ? firstLacks(gaps[0]!.lacks) : null, others = gaps.length - 1;
  const names = (list: readonly string[]) => list.join(t('gameVerify.listSeparator')), rest = untried.length - NAMED_MOMENTS;
  const lacking = first ? t(first.more ? 'chat.nextStage.lacksMore' : 'chat.nextStage.lacks', { screen: gaps[0]!.name, list: first.list })
    + (others > 1 ? t('chat.nextStage.lacksOthers', { n: others }) : others ? t('chat.nextStage.lacksOther') : '') : '';
  const unplayed = untried.length ? t(rest > 0 ? 'chat.nextStage.unseenMore' : 'chat.nextStage.unseen', { list: names(untried.slice(0, NAMED_MOMENTS)), n: rest }) : '';
  const hint = incomplete ? `${lacking}${lacking && unplayed && !lacking.endsWith('。') ? ' ' : ''}${unplayed}`
    : status === 'ready' ? t(onStartHere ? 'chat.nextStage.hintHere' : 'chat.nextStage.hint')
    : stale ? t('chat.nextStage.compareStale', staleWords)
    : status === 'needs-comparison' ? t('chat.nextStage.compare')
    : status === 'needs-record' ? t('chat.nextStage.record')
    : status === 'needs-replay' ? t('chat.nextStage.replay') : status === 'missing' ? t('chat.nextStage.missing') : t('chat.nextStage.checking');

  /** What the agent still has to do, as the message that asks for it. */
  const request = stale ? t('chat.nextStage.askCompareStale', staleWords)
    : status === 'needs-comparison' ? t('chat.nextStage.askCompare')
    : status === 'needs-record' ? t('chat.nextStage.askRecord')
    : status === 'needs-replay' ? t('chat.nextStage.askReplay')
    : incomplete ? [...(lacks ? [t('chat.nextStage.askLacks', { stage: stage!.number! })] : []),
      ...(untried.length ? [t('chat.nextStage.askUnseen', { stage: stage!.number!, list: names(untried) })] : [])].join('\n\n') : null;

  const asksAgent = Boolean(request && onAsk);
  const whole = blocked || failed || incomplete;

  async function finish(message: string) {
    if (!onAsk || busy || !open) return;
    setBusy(true);
    try {
      await onAsk(message);
    } finally {
      setBusy(false);
    }
  }

  async function start() {
    if (!onStart || busy || !open || status !== 'ready') return;
    setBusy(true);
    setFailed(false);
    try {
      if (onStartHere && shown) await onStartHere(t('chat.nextStage.startHereMessage', { stage: shown.stage, total: shown.total ?? shown.stage }));
      else if (!await onStart()) setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${styles.collapsible} accordion-collapsible${open ? ' open' : ''}`} aria-hidden={!open} data-testid="next-stage-line">
      <div className="accordion-collapsible-inner">
        <div className={asksAgent || status === 'missing' ? `${styles.line} ${styles.stacked}` : styles.line}>
          <p className={whole ? `${styles.hint} ${styles.full}` : styles.hint} title={whole ? undefined : hint}>
            {failed ? <span role="alert">{t('chat.nextStage.failed')}</span> : hint}
          </p>
          {lacks && open && onSeeLacks ? (
            <button type="button" className={styles.see} data-testid="next-stage-see-lacks" onClick={onSeeLacks}>{t('chat.nextStage.seeLacks')}</button>
          ) : null}
          {request && open && onAsk ? (
            // The user may well go on without what is missing, so that is no more urgent than the next stage.
            <Button size="sm" variant={incomplete ? 'secondary' : 'primary'} disabled={busy} data-testid="next-stage-finish" onClick={() => { void finish(request); }}>
              {t(lacks ? 'chat.nextStage.makeLacks' : incomplete ? 'chat.nextStage.makeSeen' : 'chat.nextStage.finish')}
            </Button>
          ) : status === 'missing' && open ? (
            <Button size="sm" variant="secondary" data-testid="next-stage-check-again" onClick={() => setChecks((count) => count + 1)}>
              {t('chat.nextStage.checkAgain')}
            </Button>
          ) : null}
          {shown?.total ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || !open || status !== 'ready'}
              tabIndex={open ? 0 : -1}
              data-testid="next-stage-start"
              onClick={() => { void start(); }}
            >
              {t(onStartHere ? 'chat.nextStage.startHere' : 'chat.nextStage.start', { stage: shown.stage, total: shown.total })}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
