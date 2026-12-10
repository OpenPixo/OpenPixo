/**
 * The shell check of a read-only turn (Plan mode, and every turn of a new game before its plan
 * is approved): one function that says whether a shell command runs only the host CLI.
 *
 * The same text runs in two places. The daemon calls it for Claude Code's Bash and PowerShell
 * tools (`readOnlyTurnClaudeDecision`), and OpenCode's read-only guard plugin carries a copy of
 * its source, taken with `Function.prototype.toString` when the plugin is written
 * (`opencode-read-only-guard.ts`). So both functions here must stay self-contained: no imports,
 * no module constants, nothing from outside their own bodies except their arguments and
 * built-ins.
 */

/**
 * Which shell's rules a command is judged by.
 * - `bash`: Claude Code's Bash tool, which hands the command to bash as it is.
 * - `powershell`: Claude Code's PowerShell tool, or OpenCode once its shell is known to be
 *   PowerShell.
 * - `any`: OpenCode when its shell is not known to be PowerShell. The command must be safe in
 *   PowerShell, in bash as OpenCode runs it (inside `eval "<JSON text>"`, which expands `$` and
 *   backticks even inside single quotes), and in cmd.exe.
 */
export type ReadOnlyShell = 'bash' | 'powershell' | 'any';

/**
 * True when the command runs only one of the given host CLI subcommands, with nothing chained,
 * redirected, substituted or evaluated beside it, in the shell named. Fails closed: unbalanced
 * quoting, anything unusual, or any exception is a refusal.
 *
 * Two shapes are allowed: one line, `<host CLI> <subcommand> <arguments>`; and, in PowerShell
 * only, a single-quoted here-string piped into one such line, which is how a long prompt
 * reaches `--prompt-file -`. A single-quoted here-string runs nothing inside it.
 */
export function readOnlyShellCommandAllowed(
  command: string,
  shell: ReadOnlyShell,
  subcommands: readonly string[],
  /** Read-only commands allowed besides the host CLI (OpenCode's `ls`, `git status`, …). */
  probes: readonly string[] = [],
): boolean {
  try {
    if (typeof command !== 'string' || !Array.isArray(subcommands) || subcommands.length === 0 || !Array.isArray(probes)) return false;
    // Outside quotes these chain a second command, run one inside this one, or write a file.
    // Parentheses matter to PowerShell, which evaluates `(…)` in an argument. The Unicode line
    // breaks and NUL are refused anywhere: no allowed command needs them.
    const controls = /[;&|<>`\n\r()\u0085\u2028\u2029]/;
    const psSingle = /['\u2018\u2019\u201a\u201b]/;
    const psDouble = /["\u201c\u201d\u201e]/;
    const hostCli = new RegExp(String.raw`^(?:"?\$\{?PIXO_NODE_BIN\}?"?\s+"?\$\{?PIXO_BIN\}?"?|&\s*"?\$env:PIXO_NODE_BIN"?\s+"?\$env:PIXO_BIN"?|pixo)\s+(?:${
      subcommands.map(sub => sub.trim().split(/\s+/).join(String.raw`\s+`)).join('|')
    })(?=\s|$)`);

    /**
     * True when the line runs only itself: nothing chained, redirected or substituted, outside
     * quotes or inside double quotes, where both shells still run `$(…)` (and bash backticks).
     * Each shell's own quoting is followed, because a string one shell sees as closed the other
     * reads on past: PowerShell has no backslash escape and also closes a string at a curly
     * quote; bash reads `$'…'` with backslash escapes. Unbalanced quoting is refused.
     */
    const runsOnlyItself = (line: string, kind: 'bash' | 'powershell'): boolean => {
      if (/[\0\u0085\u2028\u2029]/.test(line)) return false;
      const single = kind === 'powershell' ? psSingle : /'/;
      const double = kind === 'powershell' ? psDouble : /"/;
      const escape = kind === 'powershell' ? '`' : '\\';
      let i = 0;
      while (i < line.length) {
        const char = line[i]!;
        // bash reads `$'…'` with backslash escapes and `$"…"` as a translated string; neither
        // is needed, and the first closes where a plain single-quoted string would not.
        if (kind === 'bash' && char === '$' && (line[i + 1] === '\'' || line[i + 1] === '"')) return false;
        if (single.test(char)) {
          let end = i + 1;
          for (; end < line.length; end += 1) {
            if (!single.test(line[end]!)) continue;
            // PowerShell writes a quote inside single quotes by doubling it.
            if (kind === 'powershell' && single.test(line[end + 1] ?? '')) { end += 1; continue; }
            break;
          }
          if (end >= line.length) return false;
          i = end + 1;
          continue;
        }
        if (double.test(char)) {
          let end = i + 1;
          for (; end < line.length; end += 1) {
            const inner = line[end]!;
            if (inner === escape) { end += 1; continue; }
            if (inner === '$' && line[end + 1] === '(') return false;
            if (kind === 'bash' && inner === '`') return false;
            if (!double.test(inner)) continue;
            if (kind === 'powershell' && double.test(line[end + 1] ?? '')) { end += 1; continue; }
            break;
          }
          if (end >= line.length) return false;
          i = end + 1;
          continue;
        }
        // An escaped character outside quotes is still refused if it is a control character
        // (`\;` is literal in bash but a separator in PowerShell), and never opens a quote.
        if (kind === 'bash' && char === '\\') {
          if (controls.test(line[i + 1] ?? '')) return false;
          i += 2;
          continue;
        }
        if (controls.test(char) || (char === '$' && line[i + 1] === '(')) return false;
        i += 1;
      }
      return true;
    };

    /**
     * bash as OpenCode runs it: `eval "<the command as a JSON string>"`. The outer double quotes
     * expand `$…` and backticks before `eval` reads the command, even inside its single quotes,
     * and `eval` then reads the expanded values as code. So `$` may appear only as `$NAME` or
     * `${NAME}` inside double quotes, where the value stays one quoted word.
     */
    const evalSafe = (line: string): boolean => {
      if (/[`^%]/.test(line)) return false; // backticks; `^` and `%` for cmd.exe
      let quote: '' | '\'' | '"' = '';
      for (let i = 0; i < line.length; i += 1) {
        const char = line[i]!;
        // A backslash keeps `eval` from reading the next character as a quote, but it does not
        // stop the outer double quotes from expanding a `$` after it.
        if (quote !== '\'' && char === '\\') {
          if (line[i + 1] === '$') return false;
          i += 1;
          continue;
        }
        if (char === '$') {
          if (quote !== '"') return false;
          const rest = line.slice(i + 1);
          if (!/^(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})/.test(rest)) return false;
          continue;
        }
        if (quote === '' && (char === '\'' || char === '"')) quote = char;
        else if (quote !== '' && char === quote) quote = '';
      }
      return quote === '';
    };

    const probe = probes.length > 0
      ? new RegExp(String.raw`^(?:${probes.map(name => name.trim().split(/\s+/).join(String.raw`\s+`)).join('|')})(?=\s|$)`)
      : null;
    const singleLine = (line: string, kind: 'bash' | 'powershell'): boolean => {
      const trimmed = line.trim();
      if (probe && probe.test(trimmed)) {
        // `git log --output=<file>` writes a file (git takes any unambiguous prefix of an
        // option), and `--ext-diff` runs a configured program.
        if (/^git\s/.test(trimmed) && /(?:^|\s)["'\u2018\u2019\u201c\u201d]*--(?:ou|ext)/i.test(trimmed)) return false;
        return runsOnlyItself(trimmed, kind);
      }
      if (!hostCli.test(trimmed)) return false;
      // The PowerShell form starts with the call operator `&`; judge only what follows it.
      // (bash will not even parse a line that starts with `&`, so the same strip is safe there.)
      return runsOnlyItself(trimmed.replace(/^&\s*/, ''), kind);
    };

    const trimmed = command.trim();
    if (shell === 'bash') return singleLine(trimmed, 'bash');
    if (shell === 'any') return singleLine(trimmed, 'powershell') && singleLine(trimmed, 'bash') && evalSafe(trimmed);
    if (shell !== 'powershell') return false;
    if (singleLine(trimmed, 'powershell')) return true;

    // [$OutputEncoding = [Text.UTF8Encoding]::new($false)]   (on its own line, or ended by `;`)
    // @'
    // <prompt>
    // '@ | <host CLI line>
    const hereString = /^(?:\$OutputEncoding[ \t]*=[ \t]*\[(?:System\.)?Text\.UTF8Encoding\]::new\([ \t]*\$false[ \t]*\)[ \t]*(?:;[ \t]*(?:\r?\n[ \t]*)?|\r?\n[ \t]*))?@'[ \t]*\r?\n([\s\S]*?)\r?\n'@[ \t]*\|[ \t]*([^\r\n]+)$/.exec(trimmed);
    if (!hereString) return false;
    const body = hereString[1]!;
    // PowerShell ends the here-string at the first line that starts with a closing quote and
    // `@`, wherever this pattern matched. Any such line in the body, or a line break the pattern
    // did not split on, is refused rather than guessed about.
    if (/[\0\u0085\u2028\u2029]/.test(body)) return false;
    if (body.split(/\r\n|\r|\n/).some(line => /^\s*['\u2018\u2019\u201a\u201b]@/.test(line))) return false;
    return singleLine(hereString[2]!, 'powershell');
  } catch {
    return false;
  }
}

/**
 * The shell OpenCode 1.18 gives its bash tool, as far as it can be known for sure: the config's
 * `shell`, else `SHELL`, else the first of pwsh and powershell found on PATH (then Git Bash, then
 * cmd.exe). Only a Windows run with no other shell named and PowerShell on PATH is `powershell`;
 * everything else is judged by the strict `any` rules.
 */
export function openCodeReadOnlyShell(
  platform: string,
  preferred: string | undefined,
  which: ((name: string) => unknown) | undefined,
): ReadOnlyShell {
  try {
    if (platform !== 'win32') return 'any';
    const named = typeof preferred === 'string' ? preferred.trim() : '';
    if (named) {
      const name = (named.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '').toLowerCase();
      if (name !== 'pwsh' && name !== 'powershell') return 'any';
    }
    if (typeof which !== 'function') return 'any';
    return which('pwsh') || which('powershell') ? 'powershell' : 'any';
  } catch {
    return 'any';
  }
}
