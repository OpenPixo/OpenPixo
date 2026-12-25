import { describe, expect, it } from 'vitest';
import { isUsageLimitFailure, readUsageLimitReset } from '../src/runtime/usage-limit.js';

describe('a usage limit that resets by itself', () => {
  it.each([
    ["You've hit your session limit; resets at 3:10am.", 'at', '3:10am'],
    ["You've hit your limit · resets 3pm (America/Los_Angeles)", 'at', '3pm (America/Los_Angeles)'],
    ['5-hour limit reached ∙ resets 11:30pm', 'at', '11:30pm'],
    ['Weekly limit reached ∙ resets Oct 9, 5pm', 'at', 'Oct 9, 5pm'],
    ["You've hit your usage limit. Upgrade to Pro (https://example.com) or try again in 3 days 4 hours 5 minutes.", 'in', '3 days 4 hours 5 minutes'],
    ["You've hit your usage limit. Visit https://example.com/usage to purchase more credits or try again at 3:04 PM.", 'at', '3:04 PM'],
    ["You've hit your usage limit. To get more access now, or try again at Nov 5th, 2025 3:04 PM.", 'at', 'Nov 5th, 2025 3:04 PM'],
    ['RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 148h43m22s.', 'in', '148h43m22s'],
    ['"message":"Monthly usage limit reached. Resets in 6 days. Enable usage at https://example.com"', 'in', '6 days'],
    ['usage limit reached, try again after 2026-08-12T06:34:47Z.', 'at', '2026-08-12T06:34:47Z'],
    ['Usage limit reached for 5 hour. Your limit will reset at 2026-01-03 17:40:33', 'at', '2026-01-03 17:40:33'],
    ['Weekly limit reached, resets Jan 5.', 'at', 'Jan 5'],
  ])('reads the time as the CLI wrote it: %s', (text, kind, reset) => {
    expect(readUsageLimitReset(text)).toEqual({ kind, text: reset });
    expect(isUsageLimitFailure(text)).toBe(true);
  });

  it('knows a plan limit that does not say when it resets, and names no time', () => {
    for (const text of [
      'You have hit your usage limit. Try again after reset.', 'Individual quota reached.', "You've hit your Opus limit",
      // Part of a date in a form we do not read must not be passed off as the time.
      'Usage limit reached. Resets on 12/25 at 10:00', 'Usage limit reached. Resets 25 Dec 10:00', 'Usage limit reached. Resets at 5',
    ]) {
      expect(isUsageLimitFailure(text)).toBe(true);
      expect(readUsageLimitReset(text)).toBeNull();
    }
  });

  it.each([
    'Insufficient Balance',
    'You exceeded your current quota, please check your plan and billing details.',
    'Your workspace is out of credits. Add credits to continue.',
    'Quota exceeded',
    'Rate limit reached for gpt-6 on tokens per min (TPM): Limit 30000, Used 29000. Please try again in 8.2s.',
    'HTTP 429 Too Many Requests, try again in 5s',
    'The level resets at 3 lives',
    'Daily limit: 3 runs',
    null,
  ])('is not one: %s', (text) => {
    expect(isUsageLimitFailure(text)).toBe(false);
  });
});
