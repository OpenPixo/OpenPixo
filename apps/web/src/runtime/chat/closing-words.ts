import { PIXO_DONE_TAG_RE, type PersistedAgentEvent } from '@openpixo/contracts';

/**
 * What a reply says after its last step, as one plain line. The first words of a turn only
 * announce what the agent is about to do. Empty when the turn ended on a step.
 */
export function closingWords({ content, events }: { content: string; events?: readonly PersistedAgentEvent[] | undefined }): string {
  let after: string | null = null;
  for (const event of events ?? []) {
    if (event.kind === 'tool_use' || event.kind === 'tool_result') after = '';
    else if (event.kind === 'text' && after !== null) after += event.text;
  }
  const said = after ?? content;
  return said
    .split(PIXO_DONE_TAG_RE).at(-1)!
    // A card is not a sentence, and nothing worth quoting follows one.
    .split(/<[a-z][\w-]*[\s/>]/iu)[0]!
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/^\s*(?:#{1,6}|[-*>]|\d{1,2}[.)])\s+/gmu, '')
    .replace(/[*`]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}
