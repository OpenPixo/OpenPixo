import type { ClaudeApprovalInput, ClaudeApprovalResult } from '@openpixo/contracts';

/**
 * A read-only turn (Plan mode, and every turn of a new game before its plan is
 * approved) must not change the project, whatever the model decides. Each
 * runtime gets the strongest thing it offers: Codex a read-only sandbox, Claude
 * Code no edit tools plus a host decision on each shell command, OpenCode
 * deny rules in its permission config. The one thing still allowed is the host
 * CLI, which reaches the daemon; the daemon applies its own gate to that.
 */

export const READ_ONLY_TURN_MESSAGE = 'OpenPixo keeps this project read-only until the user approves the plan. Do not try another way to make this change. Finish the conversation or the plan, and ask the user to approve it.';

export const READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'] as const;

/** What an agent's tool token may do on a read-only turn: read, look at images, and make concept art. */
export const READ_ONLY_TURN_TOOL_OPERATIONS = [
  'approvals:request', 'project:next-steps:read', 'game:tuning:read', 'checkpoint:read',
  'style:read', 'style:write', 'asset:read', 'image:look', 'cloud:tool', 'media:generate', 'deliverable-syntax:check',
] as const;

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
type Shell = 'bash' | 'powershell';
// The host CLI subcommands that read, look at or make concept art. Nothing that scaffolds.
// `look` sends one picture to the image viewer and prints its answer; the token may already
// do it on a read-only turn (`image:look`), and without it the OpenPixo-credits agent, which
// does not see pictures, cannot check the style samples it is planning with.
const HOST_CLI_SUBCOMMANDS = [
  'media generate', 'media wait',
  'style list', 'style info', 'style set', 'style get', 'style reference',
  'recipe list', 'recipe show',
  'project game-setup',
  'look',
] as const;
const HOST_CLI = new RegExp(String.raw`^(?:"?\$\{?PIXO_NODE_BIN\}?"?\s+"?\$\{?PIXO_BIN\}?"?|&\s*"?\$env:PIXO_NODE_BIN"?\s+"?\$env:PIXO_BIN"?|pixo)\s+(?:${HOST_CLI_SUBCOMMANDS.map(sub => sub.replace(' ', String.raw`\s+`)).join('|')})\b`);
// Outside quotes these chain a second command, run one inside this one, or write a file.
// Parentheses matter to PowerShell, which evaluates `(…)` in an argument.
const SHELL_CONTROL = /[;&|<>`\n\r()]/;
const POWERSHELL_SINGLE_QUOTE = /['\u2018\u2019\u201a\u201b]/;
const POWERSHELL_DOUBLE_QUOTE = /["\u201c\u201d\u201e]/;

/**
 * True when the command runs only itself: nothing chained, redirected or substituted,
 * outside quotes or inside double quotes, where both shells still run `$(…)` (and bash
 * backticks). Each shell's own quoting is followed, because a string one shell sees as
 * closed the other reads on past: PowerShell has no backslash escape and also closes a
 * string at a curly quote. Unbalanced quoting is refused.
 */
function runsOnlyItself(command: string, shell: Shell): boolean {
  const single = shell === 'powershell' ? POWERSHELL_SINGLE_QUOTE : /'/;
  const double = shell === 'powershell' ? POWERSHELL_DOUBLE_QUOTE : /"/;
  const escape = shell === 'powershell' ? '`' : '\\';
  let i = 0;
  while (i < command.length) {
    const char = command[i]!;
    if (single.test(char)) {
      let end = i + 1;
      for (; end < command.length; end += 1) {
        if (!single.test(command[end]!)) continue;
        // PowerShell writes a quote inside single quotes by doubling it.
        if (shell === 'powershell' && single.test(command[end + 1] ?? '')) { end += 1; continue; }
        break;
      }
      if (end >= command.length) return false;
      i = end + 1;
      continue;
    }
    if (double.test(char)) {
      let end = i + 1;
      for (; end < command.length; end += 1) {
        const inner = command[end]!;
        if (inner === escape) { end += 1; continue; }
        if (inner === '$' && command[end + 1] === '(') return false;
        if (shell === 'bash' && inner === '`') return false;
        if (!double.test(inner)) continue;
        if (shell === 'powershell' && double.test(command[end + 1] ?? '')) { end += 1; continue; }
        break;
      }
      if (end >= command.length) return false;
      i = end + 1;
      continue;
    }
    // An escaped character outside quotes is still refused if it is a control character
    // (`\;` is literal in bash but a separator in PowerShell), and never opens a quote.
    if (shell === 'bash' && char === '\\') {
      if (SHELL_CONTROL.test(command[i + 1] ?? '')) return false;
      i += 2;
      continue;
    }
    if (SHELL_CONTROL.test(char) || (char === '$' && command[i + 1] === '(')) return false;
    i += 1;
  }
  return true;
}

function isHostCliCommand(command: string, shell: Shell): boolean {
  const trimmed = command.trim();
  if (!HOST_CLI.test(trimmed)) return false;
  // The PowerShell leading form starts with `&`; judge only what follows it. (Bash will not
  // even parse a line that starts with `&`, so the same strip is safe there.)
  return runsOnlyItself(trimmed.replace(/^&\s*/, ''), shell);
}

/**
 * What the host answers Claude Code's permission tool during a read-only turn,
 * or null when the request goes on to the user as usual. Claude Code itself
 * allows read-only commands without asking, so a shell command that reaches
 * this point is one it could not call safe.
 */
export function readOnlyTurnClaudeDecision(payload: ClaudeApprovalInput): ClaudeApprovalResult | null {
  const tool = payload.tool_name;
  if ((READ_ONLY_TURN_CLAUDE_DISALLOWED_TOOLS as readonly string[]).includes(tool)) {
    return { behavior: 'deny', message: READ_ONLY_TURN_MESSAGE };
  }
  if (!SHELL_TOOLS.has(tool)) return null;
  const command = typeof payload.input.command === 'string' ? payload.input.command : '';
  return isHostCliCommand(command, tool === 'PowerShell' ? 'powershell' : 'bash')
    ? { behavior: 'allow', updatedInput: payload.input }
    : { behavior: 'deny', message: READ_ONLY_TURN_MESSAGE };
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
const OPENCODE_READ_PROBES = ['ls', 'dir', 'cat', 'type', 'git status', 'git log'] as const;
// Listed last so they win over every allow: anything that chains, redirects or substitutes.
// `?*&*` spares only PowerShell's call operator at the very start of a command, which the
// PowerShell form needs; any other `&` (`a & b`, `&&`, a second `& cmd`) is still refused.
const OPENCODE_SHELL_CONTROL = ['*;*', '?*&*', '*|*', '*>*', '*<*', '*`*', '*$(*', '*\n*', '*\r*'] as const;

function openCodeReadOnlyBashRules(): Record<string, 'allow' | 'deny'> {
  const rules: Record<string, 'allow' | 'deny'> = { '*': 'deny' };
  const allow = (command: string) => { rules[command] = 'allow'; rules[`${command} *`] = 'allow'; };
  for (const form of OPENCODE_HOST_CLI_FORMS) for (const sub of HOST_CLI_SUBCOMMANDS) allow(`${form} ${sub}`);
  for (const probe of OPENCODE_READ_PROBES) allow(probe);
  for (const pattern of OPENCODE_SHELL_CONTROL) rules[pattern] = 'deny';
  return rules;
}

/**
 * OpenCode config for a read-only turn, merged over the run's provider config.
 * Later rules win in OpenCode's wildcard table, so the catch-all deny comes first and
 * the shell-control denies come last. No rule matches on a fragment such as
 * `*PIXO_BIN*`, which any command could carry in an argument or a comment.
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
      bash: openCodeReadOnlyBashRules(),
    },
  };
}
