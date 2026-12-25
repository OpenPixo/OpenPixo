/** What the error card says when a run ended for a reason the user can act on. */
import { describe, expect, it } from 'vitest';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';
import { resolveRunFailureUi, type RunFailureUi } from '../../src/runtime/failure-guidance';

function say(dict: Record<string, string>, ui: RunFailureUi) {
  const fill = (key: string | null) => (key ? dict[key]! : '').replace(/\{(\w+)\}/g, (slot, name: string) =>
    ({ agent: 'Codex', ...ui.messageVars } as Record<string, string>)[name] ?? slot);
  return { title: fill(ui.titleKey), body: fill(ui.messageKey) };
}

describe('a usage limit of the user\'s own plan', () => {
  const limit = (raw: string) => resolveRunFailureUi('RATE_LIMITED', 'usage_limit', 'codex', raw);

  it.each([
    ["You've hit your usage limit. Visit https://example.com to purchase more credits or try again at 3:04 PM.",
      'It resets at 3:04 PM.', '3:04 PM'],
    ['RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 148h43m22s.',
      'It resets in 148h43m22s, counted from when this run stopped.', '148h43m22s'],
  ])('says when it resets, as the CLI wrote it: %s', (raw, sentence, time) => {
    const ui = limit(raw);
    expect(say(en, ui).title).toBe('Usage limit reached');
    expect(say(en, ui).body).toContain(sentence);
    expect(say(zhCN, ui).body).toContain(time);
    expect(ui.primaryAction).toBe('retry');
  });

  it('names no time when the CLI gave none, and never asks for a top-up', () => {
    const ui = limit('You have hit your usage limit.');
    for (const dict of [en, zhCN]) {
      const { body } = say(dict, ui);
      expect(body).not.toMatch(/\{|top up|充值/i);
    }
    expect(say(en, ui).body).toContain('resets by itself');
  });

  it('leaves an empty balance the card that asks for a top-up', () => {
    const ui = resolveRunFailureUi('RATE_LIMITED', 'hard_quota', 'codex', 'Insufficient Balance');
    expect(say(en, ui).body).toMatch(/top up/i);
    expect(ui.primaryAction).not.toBe('retry');
  });
});

describe('a run that OpenPixo closing cut off', () => {
  it.each([
    ['from the stored message', 'DAEMON_RESTARTED', 'interrupted'],
    ['with only the code', 'DAEMON_RESTARTED', null],
  ])('says so, that the files are kept, and how to go on (%s)', (_name, code, detail) => {
    const ui = resolveRunFailureUi(code, detail, 'claude', 'Run interrupted because the daemon restarted.');
    expect(say(en, ui).title).toBe('OpenPixo closed during this task');
    expect(say(en, ui).body).toMatch(/files .* kept.*continue/i);
    expect(say(zhCN, ui).body).toMatch(/文件都还在.*继续/);
    expect(ui.primaryAction).toBe('retry');
    expect(ui.continuesWhenResumable).toBe(true);
  });
});

describe('a CLI whose permission settings could not be checked', () => {
  it('names the CLI, says nothing was changed, offers another try and says what to do if that never helps', () => {
    const ui = resolveRunFailureUi('AGENT_CHECK_UNANSWERED', null, 'codex', 'raw text');
    expect(say(en, ui).title).toBe('Codex did not respond');
    expect(say(en, ui).body).toContain('Nothing was changed');
    expect(say(en, ui).body).toContain('update or reinstall Codex');
    expect(say(zhCN, ui).body).toContain('更新或重新安装 Codex');
    expect(say(zhCN, ui).body).toContain('没有任何改动');
    expect(ui.primaryAction).toBe('retry');
  });
});
