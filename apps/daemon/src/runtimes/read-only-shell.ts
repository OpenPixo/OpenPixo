/**
 * The shell check of a read-only turn (Plan mode, and every turn of a new game before its plan
 * is approved): one function that says whether a shell command runs only the host CLI.
 *
 * The same code runs in two places. The daemon calls it for Claude Code's Bash and PowerShell
 * tools (`readOnlyTurnClaudeDecision`), and OpenCode's read-only guard plugin
 * (`opencode-read-only-guard.ts`) carries it into OpenCode. Its one source is the JavaScript text
 * below: the daemon compiles that text once, and the plugin embeds it unchanged. It must not be
 * copied out of compiled code (`Function.prototype.toString`), because a bundled daemon is not
 * the code that was written: esbuild's `keepNames` wraps inner functions in a `__name(…)` helper
 * the plugin file does not have, and every check then threw and refused (2026-12-11).
 *
 * Rules for the text: plain JavaScript that runs in Node and Bun, no imports, nothing from
 * outside its own functions but their arguments and built-ins, and no backtick or `$` followed
 * by `{` outside a backslash escape (it lives in a template literal). Write a backtick as `\x60`.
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

export const READ_ONLY_SHELL_SOURCE = String.raw`
/**
 * True when the command runs only one of the given host CLI subcommands (or, on OpenCode, one of
 * the read-only probes), with nothing chained, redirected, substituted or evaluated beside it, in
 * the shell named. Fails closed: unbalanced quoting, anything unusual, or any exception refuses.
 *
 * Two shapes are allowed: one line, "<host CLI> <subcommand> <arguments>"; and, in PowerShell
 * only, a single-quoted here-string piped into one such line, which is how a long prompt reaches
 * "--prompt-file -". A single-quoted here-string runs nothing inside it.
 */
function readOnlyShellCommandAllowed(command, shell, subcommands, probes) {
  try {
    if (probes === undefined) probes = [];
    if (typeof command !== 'string' || !Array.isArray(subcommands) || subcommands.length === 0 || !Array.isArray(probes)) return false;
    // Outside quotes these chain a second command, run one inside this one, or write a file.
    // Parentheses matter to PowerShell, which evaluates (...) in an argument. The Unicode line
    // breaks are refused anywhere: no allowed command needs them.
    var controls = /[;&|<>\x60\n\r()\u0085\u2028\u2029]/;
    var psSingle = /['\u2018\u2019\u201a\u201b]/;
    var psDouble = /["\u201c\u201d\u201e]/;
    var words = function (list) {
      return list.map(function (item) { return String(item).trim().split(/\s+/).join('\\s+'); }).join('|');
    };
    var hostCli = new RegExp('^(?:"?\\$\\{?PIXO_NODE_BIN\\}?"?\\s+"?\\$\\{?PIXO_BIN\\}?"?|&\\s*"?\\$env:PIXO_NODE_BIN"?\\s+"?\\$env:PIXO_BIN"?|pixo)\\s+(?:' + words(subcommands) + ')(?=\\s|$)');
    var probe = probes.length > 0 ? new RegExp('^(?:' + words(probes) + ')(?=\\s|$)') : null;

    // True when the line runs only itself: nothing chained, redirected or substituted, outside
    // quotes or inside double quotes, where both shells still run $(...) (and bash backticks).
    // Each shell's own quoting is followed, because a string one shell sees as closed the other
    // reads on past: PowerShell has no backslash escape and also closes a string at a curly
    // quote; bash reads $'...' with backslash escapes. Unbalanced quoting is refused.
    var runsOnlyItself = function (line, kind) {
      if (/[\0\u0085\u2028\u2029]/.test(line)) return false;
      var single = kind === 'powershell' ? psSingle : /'/;
      var double = kind === 'powershell' ? psDouble : /"/;
      var escape = kind === 'powershell' ? '\x60' : '\\';
      var i = 0;
      while (i < line.length) {
        var char = line[i];
        // bash reads $'...' with backslash escapes and $"..." as a translated string; neither is
        // needed, and the first closes where a plain single-quoted string would not.
        if (kind === 'bash' && char === '$' && (line[i + 1] === "'" || line[i + 1] === '"')) return false;
        var end;
        if (single.test(char)) {
          for (end = i + 1; end < line.length; end += 1) {
            if (!single.test(line[end])) continue;
            // PowerShell writes a quote inside single quotes by doubling it.
            if (kind === 'powershell' && single.test(line[end + 1] || '')) { end += 1; continue; }
            break;
          }
          if (end >= line.length) return false;
          i = end + 1;
          continue;
        }
        if (double.test(char)) {
          for (end = i + 1; end < line.length; end += 1) {
            var inner = line[end];
            if (inner === escape) { end += 1; continue; }
            if (inner === '$' && line[end + 1] === '(') return false;
            if (kind === 'bash' && inner === '\x60') return false;
            if (!double.test(inner)) continue;
            if (kind === 'powershell' && double.test(line[end + 1] || '')) { end += 1; continue; }
            break;
          }
          if (end >= line.length) return false;
          i = end + 1;
          continue;
        }
        // An escaped character outside quotes is still refused if it is a control character
        // (\; is literal in bash but a separator in PowerShell), and never opens a quote.
        if (kind === 'bash' && char === '\\') {
          if (controls.test(line[i + 1] || '')) return false;
          i += 2;
          continue;
        }
        if (controls.test(char) || (char === '$' && line[i + 1] === '(')) return false;
        i += 1;
      }
      return true;
    };

    // bash as OpenCode runs it: eval "<the command as a JSON string>". The outer double quotes
    // expand $... and backticks before eval reads the command, even inside its single quotes,
    // and eval then reads the expanded values as code. So $ may appear only as $NAME or {NAME}
    // after a $, inside double quotes, where the value stays one quoted word.
    var evalSafe = function (line) {
      if (/[\x60^%]/.test(line)) return false; // backticks; ^ and % for cmd.exe
      var quote = '';
      for (var i = 0; i < line.length; i += 1) {
        var char = line[i];
        // A backslash keeps eval from reading the next character as a quote, but it does not
        // stop the outer double quotes from expanding a $ after it.
        if (quote !== "'" && char === '\\') {
          if (line[i + 1] === '$') return false;
          i += 1;
          continue;
        }
        if (char === '$') {
          if (quote !== '"') return false;
          if (!/^(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})/.test(line.slice(i + 1))) return false;
          continue;
        }
        if (quote === '' && (char === "'" || char === '"')) quote = char;
        else if (quote !== '' && char === quote) quote = '';
      }
      return quote === '';
    };

    var singleLine = function (line, kind) {
      var trimmed = line.trim();
      if (probe && probe.test(trimmed)) {
        // "git log --output=<file>" writes a file (git takes any unambiguous prefix of an
        // option), and --ext-diff runs a configured program.
        if (/^git\s/.test(trimmed) && /(?:^|\s)["'\u2018\u2019\u201c\u201d]*--(?:ou|ext)/i.test(trimmed)) return false;
        return runsOnlyItself(trimmed, kind);
      }
      if (!hostCli.test(trimmed)) return false;
      // The PowerShell form starts with the call operator &; judge only what follows it. (bash
      // will not even parse a line that starts with &, so the same strip is safe there.)
      return runsOnlyItself(trimmed.replace(/^&\s*/, ''), kind);
    };

    var whole = command.trim();
    if (shell === 'bash') return singleLine(whole, 'bash');
    if (shell === 'any') return singleLine(whole, 'powershell') && singleLine(whole, 'bash') && evalSafe(whole);
    if (shell !== 'powershell') return false;
    if (singleLine(whole, 'powershell')) return true;

    // [$OutputEncoding = [Text.UTF8Encoding]::new($false)]   (on its own line, or ended by ;)
    // [$prompt = ]@'
    // <prompt>
    // '@ | <host CLI line>         or, after "$prompt = ":   '@  then  $prompt | <host CLI line>
    var hereString = /^(?:\$OutputEncoding[ \t]*=[ \t]*\[(?:System\.)?Text\.UTF8Encoding\]::new\([ \t]*\$false[ \t]*\)[ \t]*(?:;[ \t]*(?:\r?\n[ \t]*)?|\r?\n[ \t]*))?(?:\$([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*)?@'[ \t]*\r?\n([\s\S]*?)\r?\n'@[ \t]*(?:(?:;[ \t]*(?:\r?\n[ \t]*)?|\r?\n[ \t]*)\$([A-Za-z_][A-Za-z0-9_]*)[ \t]*)?\|[ \t]*([^\r\n]+)$/.exec(whole);
    if (!hereString) return false;
    // A variable is allowed only as the here-string's holder: assigned it, then piped, nothing else.
    var assigned = hereString[1], piped = hereString[3];
    if ((assigned === undefined) !== (piped === undefined)) return false;
    if (assigned !== undefined && assigned.toLowerCase() !== piped.toLowerCase()) return false;
    var body = hereString[2];
    // PowerShell ends the here-string at the first line that starts with a closing quote and @,
    // wherever this pattern matched. Any such line in the body, or a line break the pattern did
    // not split on, is refused rather than guessed about.
    if (/[\0\u0085\u2028\u2029]/.test(body)) return false;
    if (body.split(/\r\n|\r|\n/).some(function (line) { return /^\s*['\u2018\u2019\u201a\u201b]@/.test(line); })) return false;
    return singleLine(hereString[4], 'powershell');
  } catch (error) {
    return false;
  }
}

/**
 * The shell OpenCode 1.18 gives its bash tool, as far as it can be known for sure: the config's
 * "shell", else SHELL, else the first of pwsh and powershell found on PATH (then Git Bash, then
 * cmd.exe). Only a Windows run with no other shell named and PowerShell on PATH is "powershell";
 * everything else is judged by the strict "any" rules.
 */
function openCodeReadOnlyShell(platform, preferred, which) {
  try {
    if (platform !== 'win32') return 'any';
    var named = typeof preferred === 'string' ? preferred.trim() : '';
    if (named) {
      var name = (named.split(/[\\/]/).pop() || '').replace(/\.[^.]*$/, '').toLowerCase();
      if (name !== 'pwsh' && name !== 'powershell') return 'any';
    }
    if (typeof which !== 'function') return 'any';
    return which('pwsh') || which('powershell') ? 'powershell' : 'any';
  } catch (error) {
    return 'any';
  }
}
`;

type ReadOnlyShellFunctions = {
  readOnlyShellCommandAllowed(command: string, shell: ReadOnlyShell, subcommands: readonly string[], probes?: readonly string[]): boolean;
  openCodeReadOnlyShell(platform: string, preferred: string | undefined, which: ((name: string) => unknown) | undefined): ReadOnlyShell;
};

// eslint-disable-next-line no-new-func -- the checker's one source is text that OpenCode also runs.
const compiled = new Function(`${READ_ONLY_SHELL_SOURCE}\nreturn { readOnlyShellCommandAllowed, openCodeReadOnlyShell };`)() as ReadOnlyShellFunctions;

/** See `READ_ONLY_SHELL_SOURCE`. `probes` are read-only commands allowed besides the host CLI. */
export const readOnlyShellCommandAllowed = compiled.readOnlyShellCommandAllowed;
/** See `READ_ONLY_SHELL_SOURCE`. */
export const openCodeReadOnlyShell = compiled.openCodeReadOnlyShell;
