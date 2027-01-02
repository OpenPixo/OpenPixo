import { isFreshLookKickoff, nextStageKickoffIn, parseFormAnswersHeader } from '@openpixo/contracts';

/** What the user said, as the app quotes it. Below a message the app wrote for a button only their own words count. The one answer to a single question needs neither the question nor the option's own name. */
export function ownWords(content: string): string {
  const beside = (nextStageKickoffIn(content)?.note ?? (isFreshLookKickoff(content) ? content.split('\n').slice(1).join('\n') : '')).trim();
  if (beside) return beside;
  const answers = parseFormAnswersHeader(content)?.body.trim();
  if (answers === undefined) return content.trim();
  const readable = answers.replace(/\s*\[value: [^\]\n]*\]/gu, ''), rows = readable.match(/^- [^:\n]+: /gmu) ?? [];
  return rows.length === 1 && readable.startsWith(rows[0]!) ? readable.slice(rows[0]!.length).trim() : readable;
}
