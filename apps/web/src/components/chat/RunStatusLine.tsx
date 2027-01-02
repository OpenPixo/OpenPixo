/**
 * 输入框上方那一行:**现在整体在干什么**,用一句人话说(判据在 `runtime/chat/run-status.ts`)。
 *
 * 用户原话:「希望能有一个地方一直展示当前整体在干什么,因为有些小白用户可能看不太懂
 * 整体的运行状态」。所以这一行**一直在**:跑着说在跑什么,停下说停在哪(等你回答 /
 * 已完成 / 出错),没开始说「就绪」。它永远挂着,高度不变,不会在一轮开始和结束时
 * 把输入框顶上顶下。
 *
 * 当前那一步的名字当细节带上,不写「第几步」:清单是 AI 自己的待办,「第 3 / 6 步」一直挂着时
 * 第一次用的人把它读成游戏做到哪了(2026-12-30)。
 *
 * ── 滚动管线 ────────────────────────────────────────────────────────────
 * 它住在 `ChatPane` 的 `composerNode` 里,也就是 `chat-composer-slot`(或 portal 出去的
 * 那一层)之内。那个插槽本来就在 `ChatPane` 的 ResizeObserver 名单上、挂载 / 卸载由
 * 面板级 MutationObserver 跟踪(`syncComposerSlot`),所以这一行**不需要**自己的
 * `containerRef`:它长高变矮都算进插槽的高度里。何况它的高度是钉死的一行。
 */
import type { ReactElement, ReactNode } from 'react';
import { Button } from '@openpixo/components';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import type { RunActivity, RunStatusLine as RunStatusLineData } from '../../runtime/chat/run-status';
import { Orb } from './primitives/Orb';
import record from './primitives/record.module.css';
import styles from './RunStatusLine.module.css';

const LABEL: Record<Exclude<RunActivity, 'generating' | 'waitingForChat'>, keyof Dict> = {
  idle: 'chat.status.idle',
  starting: 'chat.status.starting',
  thinking: 'chat.status.thinking',
  planning: 'chat.status.planning',
  reading: 'chat.status.reading',
  searching: 'chat.status.searching',
  browsing: 'chat.status.browsing',
  coding: 'chat.status.coding',
  writing: 'chat.status.writing',
  installing: 'chat.status.installing',
  testing: 'chat.status.testing',
  previewing: 'chat.status.previewing',
  running: 'chat.status.running',
  working: 'chat.status.working',
  replying: 'chat.status.replying',
  awaitingAnswer: 'chat.status.awaitingAnswer',
  awaitingApproval: 'chat.status.awaitingApproval',
  awaitingPlan: 'chat.status.awaitingPlan',
  reconnecting: 'chat.status.reconnecting',
  done: 'chat.status.done',
  cutShort: 'chat.status.cutShort',
  failed: 'chat.status.failed',
  stopped: 'chat.status.stopped',
};

/** A title can be the whole first message, and what follows it must stay in sight. */
const TITLE_MAX_CHARS = 24;

const GENERATING: Record<NonNullable<RunStatusLineData['surface']>, keyof Dict> = {
  image: 'chat.status.generatingImage',
  audio: 'chat.status.generatingAudio',
  video: 'chat.status.generatingVideo',
  model3d: 'chat.status.generatingModel3d',
};

export function RunStatusLine({
  status,
  trailing,
  onJumpToQuestion,
  onJumpToApproval,
}: {
  status: RunStatusLineData;
  trailing?: ReactNode;
  /**
   * Given while a question form waits for the user's answer: the waiting
   * sentence becomes a button ("A question is waiting for you", without a direction: after an answer the next one is below) that
   * brings the form back into view (owner decision 2026-11-10). It lives in
   * this always-mounted, fixed-height line so no new pinned element is needed.
   */
  onJumpToQuestion?: () => void;
  /** The same for an approval: a step of the running turn, or art that waits for the user's yes. */
  onJumpToApproval?: () => void;
}): ReactElement {
  const t = useT();
  const busy = status.tone === 'busy';
  const jump = status.activity === 'awaitingAnswer' ? onJumpToQuestion
    : status.activity === 'awaitingApproval' ? onJumpToApproval : undefined;

  let activity = status.activity === 'generating'
    ? t(GENERATING[status.surface ?? 'image'])
    : status.activity === 'waitingForChat'
      ? status.waitsFor
        ? t('chat.status.waitingForChat', { title: status.waitsFor.length > TITLE_MAX_CHARS ? `${status.waitsFor.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…` : status.waitsFor })
        : t('chat.status.waitingForOtherChat')
      : t(LABEL[status.activity]);
  if (status.activity === 'generating' && status.progress) {
    activity += status.progress.done != null
      ? t('chat.status.progress', { done: status.progress.done, total: status.progress.total })
      : t('chat.status.progressTotal', { total: status.progress.total });
  }
  if (status.stillWorking?.lastSaved) activity = t('chat.status.lastSaved', { file: status.stillWorking.lastSaved });
  /* 当前那一步就是这句话本身时(activeForm 恰好等于状态词),不说两遍 */
  const step = status.stillWorking
    ? t('chat.status.stillWorking')
    : status.step && status.step !== activity ? status.step : undefined;

  return (
    <div
      className={styles.line}
      data-testid="chat-run-status"
      data-activity={status.activity}
      data-tone={status.tone}
      role="group"
      aria-label={t('chat.status.label')}
    >
      <span className={styles.mark} aria-hidden>
        {busy
          ? <Orb state="solving" label="" className={record.orb} />
          : <span className={styles.dot} />}
      </span>
      {/* 读屏只念这一句(礼貌地、换了才念)。这里**不跑秒**:执行记录壳头已经有一只表,
          两只表起点不同(轮次 vs 壳)会对不上,同屏两个数字比一个都没有更让人困惑 */}
      <span className={styles.text} role="status">
        {jump ? (
          <Button
            variant="primary-ghost"
            size="sm"
            className={styles.jump}
            data-testid="chat-run-status-jump"
            onClick={jump}
          >
            {t(status.activity === 'awaitingAnswer' ? 'chat.status.jumpToQuestion' : 'chat.status.jumpToApproval')}
          </Button>
        ) : step ? (
          <>
            <span className={status.stillWorking ? `${styles.step} ${styles.stillWorking}` : styles.step}>{step}</span>
            <span className={styles.sep} aria-hidden>·</span>
            <span className={status.stillWorking?.lastSaved ? `${styles.activity} ${styles.savedFile}` : styles.activity}>{activity}</span>
          </>
        ) : (
          <span className={styles.step}>{activity}</span>
        )}
      </span>
      {trailing}
    </div>
  );
}
