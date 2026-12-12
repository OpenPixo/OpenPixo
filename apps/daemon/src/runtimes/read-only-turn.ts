import type { ClaudeApprovalInput, ClaudeApprovalResult } from '@openpixo/contracts';
import { readOnlyShellCommandAllowed } from './read-only-shell.js';

/**
 * A read-only turn (Plan mode, and every turn of a new game before its plan is
 * approved) must not change the project, whatever the model decides. Each
 * runtime gets the strongest thing it offers: Codex a read-only sandbox, Claude
 * Code no edit tools plus a host decision on each shell command, OpenCode no edit
 * tools and no shell unless OpenPixo's guard plugin loads and checks each command
 * (`opencode-read-only-guard.ts`). Claude Code and OpenCode judge a command with the
 * same function (`read-only-shell.ts`). The one thing still allowed is the host
 * CLI, which reaches the daemon; the daemon applies its own gate to that.
 */

export const READ_ONLY_TURN_MESSAGE = 'OpenPixo keeps this project read-only until the user approves the plan. Do not try another way to make this change. Finish the conversation or the plan, and ask the user to approve it.';

export const READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'] as const;

/** Claude Code's shell tools. On a read-only turn the host decides every call (`readOnlyTurnClaudeDecision`). */
export const READ_ONLY_TURN_CLAUDE_SHELL_TOOLS = ['Bash', 'PowerShell'] as const;

/**
 * `--settings` for a read-only Claude Code turn. An allow rule for a shell
 * command in the user's or the project's settings files ("Bash", "Bash(npm *)")
 * would run it without asking anyone. Claude Code checks ask rules before allow
 * rules, merged from every settings source, so this ask rule sends each shell
 * call to the permission prompt tool, where the host decides. With no prompt
 * tool, `-p` refuses what it would have to ask about.
 */
export const READ_ONLY_TURN_CLAUDE_SETTINGS = JSON.stringify({
  permissions: { ask: [...READ_ONLY_TURN_CLAUDE_SHELL_TOOLS] },
});

/** What an agent's tool token may do on a read-only turn: read, look at images, and make concept art. */
export const READ_ONLY_TURN_TOOL_OPERATIONS = [
  'approvals:request', 'project:next-steps:read', 'game:tuning:read', 'game:content:read', 'checkpoint:read',
  'style:read', 'style:write', 'asset:read', 'image:look', 'cloud:tool', 'media:generate', 'deliverable-syntax:check',
] as const;

const SHELL_TOOLS = new Set<string>(READ_ONLY_TURN_CLAUDE_SHELL_TOOLS);
type Shell = 'bash' | 'powershell';
// The host CLI subcommands that read, look at or make concept art. Nothing that scaffolds.
// `look` sends one picture to the image viewer and prints its answer; the token may already
// do it on a read-only turn (`image:look`), and without it the OpenPixo-credits agent, which
// does not see pictures, cannot check the style samples it is planning with.
export const HOST_CLI_SUBCOMMANDS = [
  'media generate', 'media wait',
  'style list', 'style info', 'style set', 'style get', 'style reference',
  'recipe list', 'recipe show',
  'game content list', 'game content show',
  'project game-setup',
  'look',
] as const;

/**
 * What the host answers Claude Code's permission tool during a read-only turn,
 * or null when the request goes on to the user as usual. An ask rule
 * (`READ_ONLY_TURN_CLAUDE_SETTINGS`) sends shell commands here even when a
 * settings file allows them; only the host CLI is allowed.
 */
export function readOnlyTurnClaudeDecision(payload: ClaudeApprovalInput): ClaudeApprovalResult | null {
  const tool = payload.tool_name;
  if ((READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS as readonly string[]).includes(tool)) {
    return { behavior: 'deny', message: READ_ONLY_TURN_MESSAGE };
  }
  if (!SHELL_TOOLS.has(tool)) return null;
  const command = typeof payload.input.command === 'string' ? payload.input.command : '';
  return readOnlyShellCommandAllowed(command, tool === 'PowerShell' ? 'powershell' : 'bash', HOST_CLI_SUBCOMMANDS)
    ? { behavior: 'allow', updatedInput: payload.input }
    : { behavior: 'deny', message: readOnlyShellRefusalMessage() };
}

/**
 * What a refused shell command is told on a read-only turn. It names what does run, because the
 * edit refusal (`READ_ONLY_TURN_MESSAGE`) read as "everything is blocked": hosted Flash, refused a
 * folder listing while planning, concluded it could not make concept art either and described its
 * art styles in words (2026-12-11). `probes` are the plain reads this runtime also allows.
 */
export function readOnlyShellRefusalMessage(probes: readonly string[] = []): string {
  const reads = probes.length > 0 ? `, or one plain read (${probes.join(', ')})` : '';
  return 'OpenPixo refused this one command, not the planning work. Until the user approves the plan, a shell command may '
    + `run only OpenPixo's own CLI in the form your instructions give (${HOST_CLI_SUBCOMMANDS.join(', ')})${reads}, `
    + 'alone on its line: nothing chained with ; or &&, piped or redirected, except a single-quoted here-string piped into '
    + 'media generate --prompt-file -. Making concept art, waiting for it, looking at it and setting the style all still work, '
    + 'so carry on with them. Read files with your read and search tools. Nothing else can change the project before the plan is approved.';
}

// OpenCode's shell is bash, or PowerShell on Windows, where it is what the bundled agent gets;
// the prompt gives each its own form (`& $env:PIXO_NODE_BIN $env:PIXO_BIN …`). Each allowed
// command is named in full; a trailing ` *` covers its arguments. OpenCode 1.18 checks each
// command it parses out of the line on its own, by its text.
const OPENCODE_HOST_CLI_FORMS = [
  '"$PIXO_NODE_BIN" "$PIXO_BIN"', '"${PIXO_NODE_BIN}" "${PIXO_BIN}"', '$PIXO_NODE_BIN $PIXO_BIN',
  '& $env:PIXO_NODE_BIN $env:PIXO_BIN', '& "$env:PIXO_NODE_BIN" "$env:PIXO_BIN"',
  'pixo',
] as const;
// PowerShell's own names for the same reads (`dir`, `ls`, `cat` and `type` are its aliases for
// two of them), which a model on Windows writes first. `Test-Path` only answers True or False.
export const OPENCODE_READ_PROBES = [
  'ls', 'dir', 'cat', 'type', 'git status', 'git log', 'Get-ChildItem', 'Get-Content', 'Test-Path',
] as const;
// Listed last so they win over every allow: anything that chains, redirects or substitutes.
// `?*&*` spares only PowerShell's call operator at the very start of a command, which the
// PowerShell form needs; any other `&` (`a & b`, `&&`, a second `& cmd`) is still refused.
const OPENCODE_SHELL_CONTROL = ['*;*', '?*&*', '*|*', '*>*', '*<*', '*`*', '*$(*', '*\n*', '*\r*'] as const;

/**
 * OpenCode's own permission table for the shell on a read-only turn, which the guard plugin
 * restores when it loads. A second layer only: OpenCode 1.18 asks permission just for the
 * commands its parser finds in a line, and on PowerShell a line can run code it never calls a
 * command (`[IO.File]::WriteAllText(…)`, a line ending in a lone `-`). The guard's own check of
 * the whole line is what holds.
 */
export function openCodeReadOnlyBashRules(): Record<string, 'allow' | 'deny'> {
  const rules: Record<string, 'allow' | 'deny'> = { '*': 'deny' };
  const allow = (command: string) => { rules[command] = 'allow'; rules[`${command} *`] = 'allow'; };
  for (const form of OPENCODE_HOST_CLI_FORMS) for (const sub of HOST_CLI_SUBCOMMANDS) allow(`${form} ${sub}`);
  for (const probe of OPENCODE_READ_PROBES) allow(probe);
  for (const pattern of OPENCODE_SHELL_CONTROL) rules[pattern] = 'deny';
  return rules;
}

/**
 * OpenCode config for a read-only turn, merged over the run's provider config. Edits and the
 * shell are denied outright, so OpenCode leaves both tools out. The read-only guard plugin
 * (`opencode-read-only-guard.ts`) puts the shell back with `openCodeReadOnlyBashRules()` from
 * its `config` hook and checks every command itself; if it is not staged, or OpenCode cannot
 * load it, the turn has no shell at all rather than an unchecked one.
 *
 * In the rule table later rules win, so the catch-all deny comes first and the shell-control
 * denies come last. No rule matches on a fragment such as `*PIXO_BIN*`, which any command
 * could carry in an argument or a comment.
 */
export function readOnlyTurnOpenCodeConfig(extraConfig: Record<string, unknown> = {}): Record<string, unknown> {
  const existing = extraConfig.permission && typeof extraConfig.permission === 'object' && !Array.isArray(extraConfig.permission)
    ? extraConfig.permission as Record<string, unknown>
    : {};
  return {
    ...extraConfig,
    permission: {
      ...existing,
      edit: 'deny',
      bash: 'deny',
    },
  };
}
