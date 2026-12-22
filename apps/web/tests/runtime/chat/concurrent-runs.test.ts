import { describe, expect, it } from 'vitest';
import { concurrentRunsDetail } from '../../../src/runtime/chat/concurrent-runs';
import { en } from '../../../src/i18n/locales/en';
import { zhCN } from '../../../src/i18n/locales/zh-CN';
import type { Dict } from '../../../src/i18n/types';

const translator = (dict: Dict) => (key: keyof Dict, vars: Record<string, string | number> = {}) =>
  String(dict[key]).replace(/\{(\w+)\}/gu, (_match, name: string) => String(vars[name] ?? ''));

describe('the warning when a run starts beside another in the same game', () => {
  const conversations = [{ id: 'c-sound', title: '加音效' }, { id: 'c-motion', title: '  ' }];

  it('names the other running conversations by title', () => {
    expect(concurrentRunsDetail([{ conversationId: 'c-sound' }, { conversationId: 'c-motion' }], conversations, translator(zhCN)))
      .toBe('正在运行：加音效、未命名对话。每次运行的改动和撤销各管各的，但两边都改的文件是共用的：撤销任何一边都会把它恢复。');
    expect(concurrentRunsDetail([{ conversationId: 'c-sound' }, { conversationId: null }], conversations, translator(en)))
      .toMatch(/^Running now: 加音效, an untitled conversation\. /u);
  });

  it('says nothing without another run', () => {
    expect(concurrentRunsDetail([], conversations, translator(en))).toBeNull();
  });
});
