import { describe, expect, it } from 'vitest';
import { en } from '../../../src/i18n/locales/en';
import { zhCN } from '../../../src/i18n/locales/zh-CN';
import { localizeFilesChangedReply } from '../../../src/runtime/chat/files-changed-reply';
import type { AgentEvent } from '../../../src/types';

const translate = (dict: Record<string, string>) => (key: string, vars: Record<string, string | number> = {}) =>
  dict[key]!.replace(/\{(\w+)\}/g, (_slot, name: string) => String(vars[name]));

const turn = (files: string[], fileCount = files.length): AgentEvent[] => [
  { kind: 'status', label: 'working' },
  { kind: 'diagnostic', name: 'filesystem_empty_answer_autofilled', source: 'daemon-run-finalize', fileCount, files },
  { kind: 'text', text: 'Wrote src/shop.ts.' },
];
const reply = (dict: Record<string, string>, events: AgentEvent[]) => {
  const last = localizeFilesChangedReply(events, translate(dict) as never).at(-1);
  return last?.kind === 'text' ? last.text : null;
};

describe('the closing text OpenPixo writes for a turn that only changed files', () => {
  it('says it in the language of the app and names the files', () => {
    expect(reply(en, turn(['src/shop.ts']))).toBe('The AI finished without a closing message. Changed files: `src/shop.ts`.');
    expect(reply(zhCN, turn(['src/shop.ts', 'levels.json']))).toBe('AI 做完了，但没有写总结。改动的文件：`src/shop.ts`、`levels.json`。');
  });

  it('names three files and counts the rest', () => {
    const many = turn(['a.ts', 'b.ts', 'c.ts', 'd.ts'], 12);
    expect(reply(en, many)).toBe('The AI finished without a closing message. Changed files: `a.ts`, `b.ts`, `c.ts` and others, 12 in all.');
    expect(reply(zhCN, many)).toContain('`a.ts`、`b.ts`、`c.ts` 等 12 个');
  });

  it('leaves what the agent wrote alone', () => {
    const events: AgentEvent[] = [{ kind: 'text', text: 'Wrote src/shop.ts.' }];
    expect(localizeFilesChangedReply(events, translate(zhCN) as never)).toBe(events);
  });
});
