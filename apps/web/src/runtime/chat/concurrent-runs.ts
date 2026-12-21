/**
 * 同一个游戏里另有对话的 agent 正在运行时，新一轮开跑那一刻给用户的提示（H16）。纯函数,无 DOM。
 *
 * 两个 agent 同时改一个文件夹：每次运行的改动和撤销各管各的，两边都改的文件是共用的。
 */
import type { ChatConcurrentRun } from '@openpixo/contracts';
import type { Dict } from '../../i18n/types';

type Translate = (key: keyof Dict, vars?: Record<string, string | number>) => string;

/** 按标题说出其余正在运行的对话；没有标题的记作「未命名对话」。 */
export function concurrentRunsDetail(
  others: readonly Pick<ChatConcurrentRun, 'conversationId'>[],
  conversations: readonly { id: string; title?: string | null }[],
  t: Translate,
): string | null {
  const titles = [...new Set(others.map((other) => {
    const conversation = other.conversationId ? conversations.find((item) => item.id === other.conversationId) : undefined;
    return conversation?.title?.trim() || t('chat.concurrentRunUntitled');
  }))];
  return titles.length ? t('chat.concurrentRunDetail', { conversations: titles.join(t('checkpoint.overlapRunSeparator')) }) : null;
}
