/** What the error card says when a run ended for a reason the user can act on. */
import { describe, expect, it } from 'vitest';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';
import { formatModelWindowRetryAt, formatUsageLimitReset, resolveRunFailureUi, type RunFailureUi } from '../../src/runtime/failure-guidance';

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

  it.each([
    ['3:10am', '03:10'],
    ['3pm (America/Los_Angeles)', '15:00 (America/Los_Angeles)'],
    ['12:30 AM', '00:30'],
    ['17:40', '17:40'],
    ['Oct 9, 5pm', '10月9日 17:00'],
    ['Aug 1st at 12am', '8月1日 00:00'],
    ['Nov 5th, 2025 3:04 PM', '2025年11月5日 15:04'],
    ['2026-01-03 17:40:33', '2026年1月3日 17:40'],
    ['Jan 15', '1月15日'],
    ['Feb 29, 9am', '2月29日 09:00'],
    ['Mon 9am', '星期一09:00'],
    ['2026-01-03T17:40', '2026年1月3日 17:40'],
    ['Thu, Oct 9 5pm', '10月9日 17:00'],
    ['148h43m22s', '148小时43分钟22秒钟'],
    ['3 days 4 hours 5 minutes', '3天4小时5分钟'],
    ['1 hour, 30 mins and 5 secs', '1小时30分钟5秒钟'],
    ['1.5 hours', '1.5小时'],
    ['2 weeks', '2周'],
  ])('is said in Chinese, without another clock or a date the CLI did not name: %s', (text, chinese) => {
    expect(formatUsageLimitReset(text, 'zh-CN')).toBe(chinese);
    expect(formatUsageLimitReset(text, 'en')).toBe(text);
  });

  it.each(['1 month', 'soon', '5', 'Feb 31', 'Feb 29, 2026', '25:00', '13pm', '3:75pm', '2026-13-01', 'Oct 9 to Oct 10', 'Jan 15:00', 'Mar 105pm', 'Sat9am', '2026-01-0317:40', ''])(
    'stays as the CLI wrote it when it is not surely read: %j', (text) => {
      expect(formatUsageLimitReset(text, 'zh-CN')).toBe(text);
    });

  it.each([
    ['2026-01-03T17:40:33Z', '2026-01-03T17:40:33Z'],
    ['2026-01-03 17:40 UTC', '2026-01-03T17:40Z'],
    ['2026-01-03 17:40:33 +0800', '2026-01-03T09:40:33Z'],
  ])('is told on the reader\'s own clock in both languages when it names its time zone: %s', (text, instant) => {
    for (const locale of ['zh-CN', 'en']) expect(formatUsageLimitReset(text, locale)).toBe(formatModelWindowRetryAt(instant, locale));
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
