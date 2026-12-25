/**
 * Read a usage limit of the user's own plan (Codex, Claude Code, Antigravity, OpenCode) out of what
 * the CLI said. It resets by itself, usually within hours, so nothing needs paying; an empty balance
 * is another failure. Shared by the daemon's classification and the web card.
 */

// The words CLIs use for a plan's limit. The others in ANY_LIMIT_RE also name limits that never
// reset, so they count only when the text says when.
const PLAN_LIMIT = String.raw`\b(?:session|usage) limit\b|hit your (?:[\w-]+ )?limit\b|\bquota reached\b`;
// "Rate limit reached" is about requests in one minute, not about a plan.
const ANY_LIMIT_RE = new RegExp(String.raw`${PLAN_LIMIT}|(?<!\brate )\blimit reached\b|\bquota exceeded\b|RESOURCE_EXHAUSTED`, 'gi');
const PLAN_LIMIT_RE = new RegExp(PLAN_LIMIT, 'i');

const DURATION = String.raw`\d+(?:\.\d+)?\s?(?:weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b`;
const COMPACT_DURATION = String.raw`(?:\d+[dhms])+\b`;
// A bare number is no time: "resets at 2026-01-03" must not be read as "at 20".
const CLOCK = String.raw`(?:\d{1,2}(?::\d{2}){1,2}(?:\s?[ap]m)?|\d{1,2}\s?[ap]m)\b`;
const NUMERIC_DATE = String.raw`\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\s?(?:Z|UTC|[+-]\d{2}:?\d{2}))?)?\b`;
const WEEKDAY = String.raw`(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*`;
const MONTH_DAY = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s\d{1,2}(?:st|nd|rd|th)?\b(?:,?\s\d{4}\b)?`;
const MOMENT = String.raw`${NUMERIC_DATE}|(?:${WEEKDAY},?\s)?(?:${MONTH_DAY}(?:,?\s(?:at\s)?${CLOCK})?|${CLOCK})`;
const RESET_RE = new RegExp(
  String.raw`\b(?:resets?|try again)\s+(?:in\s+(${COMPACT_DURATION}|${DURATION}(?:[\s,]+(?:and\s)?${DURATION})*)`
    + String.raw`|(?:at\s+|on\s+|after\s+)?((?:${MOMENT})(?:\s?\([\w/+ -]{2,40}\))?))`,
  'i',
);

/** `at`: a moment, `in`: a wait. `text` is exactly what the CLI wrote, because it rarely names the time zone. */
export interface UsageLimitReset {
  kind: 'at' | 'in';
  text: string;
}

/** When the limit resets, or null when the text does not say. Never guess: a wrong time is worse than none. */
export function readUsageLimitReset(text: string | null | undefined): UsageLimitReset | null {
  for (const limit of (text ?? '').matchAll(ANY_LIMIT_RE)) {
    const reset = RESET_RE.exec(text!.slice(limit.index, limit.index + 400));
    if (reset?.[1]) return { kind: 'in', text: reset[1].trim() };
    if (reset?.[2]) return { kind: 'at', text: reset[2].trim() };
  }
  return null;
}

export function isUsageLimitFailure(text: string | null | undefined): boolean {
  return PLAN_LIMIT_RE.test(text ?? '') || readUsageLimitReset(text) !== null;
}
