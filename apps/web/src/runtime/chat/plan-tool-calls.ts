import type { PersistedAgentEvent } from '@openpixo/contracts';

/**
 * A planning turn has one tool, `plan` (`apps/daemon/src/runtimes/plan-mcp-server.ts`). Each of its
 * actions does what an agent does with a command on a building turn, so the record reads it as that
 * command and every existing rule applies: an opened guide becomes "Used skill", style samples become
 * pictures, waiting for one gets no row. Without this every row was named after the tool.
 */
const PLAN_TOOL = /^(?:mcp__)?(?:openpixo_)?pixo_plan_{1,2}plan$/;
const COMMANDS: Readonly<Record<string, string>> = {
  list: 'ls',
  read: 'cat',
  look: 'cat',
  concept: 'pixo media generate --surface image --output',
  wait: 'pixo media wait',
  styles: 'pixo style list',
  styleInfo: 'pixo style info',
  styleGet: 'pixo style get',
  styleSet: 'pixo style set',
  styleReference: 'pixo style reference set',
  recipes: 'pixo recipe list',
  recipeInfo: 'pixo recipe info',
  content: 'pixo game content',
  planEdit: 'pixo game plan edit',
};
/** Codex's wrapping of a refusal: `tool call error: … Caused by: Mcp error: -32000: <what the tool said>`. */
const CODEX_REFUSAL = /^tool call error:[\s\S]*?Mcp error: -?\d+: /;

/** The tool turned the call down itself, so nothing was drawn. What the daemon answers is JSON. */
const refusedByTool = (event: PersistedAgentEvent) => event.kind === 'tool_result' && event.isError === true
  && !/^\s*\{/.test(event.content) && !/That took too long|If a generation timed out/.test(event.content);

function commandFor(input: unknown, refused: boolean): string {
  const { action, path, id } = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const name = typeof action === 'string' ? action : '';
  const target = path ?? id;
  // As a picture command, a refused sample would be one failed picture that never says why.
  const command = (refused && name === 'concept' ? undefined : COMMANDS[name]) ?? `plan ${name}`.trim();
  return typeof target === 'string' && target ? `${command} ${JSON.stringify(target)}` : command;
}

/** The same events, with calls of the planning tool as the commands they stand for. */
export function planCallsAsCommands(events: readonly PersistedAgentEvent[]): readonly PersistedAgentEvent[] {
  const calls = new Set<string>();
  for (const event of events) if (event.kind === 'tool_use' && PLAN_TOOL.test(event.name)) calls.add(event.id);
  if (calls.size === 0) return events;
  const refused = new Set(events.flatMap((event) => (event.kind === 'tool_result' && refusedByTool(event) ? [event.toolUseId] : [])));
  return events.map((event) => {
    if (event.kind === 'tool_use' && calls.has(event.id)) {
      return { ...event, name: 'Bash', input: { command: commandFor(event.input, refused.has(event.id)) } };
    }
    if (event.kind === 'tool_result' && calls.has(event.toolUseId)) return { ...event, content: event.content.replace(CODEX_REFUSAL, '') };
    return event;
  });
}
