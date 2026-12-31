import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@openpixo/contracts';
import { continueTurnPrompt } from '../../../src/runtime/chat/continue-turn-prompt';
import { tForLanguageTag } from '../../../src/i18n';
import { zhCN } from '../../../src/i18n/locales/zh-CN';

const t = tForLanguageTag('zh-CN')!;
const message = (events: unknown[] = []) => ({ id: 'a1', role: 'assistant', content: '', events }) as unknown as ChatMessage;
const cut = (reason: string) => message([{ kind: 'turn_cut_short', reason }]);
const todo = { content: '升级界面', status: 'pending' as const };

describe('continueTurnPrompt', () => {
  it('asks for a smaller first change after the output limit', () => {
    expect(continueTurnPrompt(cut('output_limit'), [], t)).toBe(zhCN['assistant.cutShortOutputMessage']);
  });

  it('asks to go on without repeating work after the step limit', () => {
    expect(continueTurnPrompt(cut('step_limit'), [], t)).toBe(zhCN['assistant.cutShortStepsMessage']);
  });

  it('lists the open todos after a cut short turn', () => {
    const prompt = continueTurnPrompt(cut('step_limit'), [todo], t)!;
    expect(prompt.startsWith(zhCN['assistant.cutShortStepsMessage'])).toBe(true);
    expect(prompt).toContain('1. 升级界面');
  });

  it('keeps the unfinished-todo message for other turns', () => {
    expect(continueTurnPrompt(message(), [todo], t)).toContain('1. [pending] 升级界面');
  });

  it('has nothing to send for a finished turn', () => {
    expect(continueTurnPrompt(message(), [], t)).toBeNull();
  });
});
