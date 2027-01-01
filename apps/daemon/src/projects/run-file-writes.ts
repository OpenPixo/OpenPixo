import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CheckpointFileChange } from '@openpixo/contracts';

/**
 * What a run wrote into its project, as far as anyone said so. Two runs of one project can run at
 * the same time (H16, 2026-12-22), and a before/after look at the folder cannot tell their writes
 * apart, so a run's own changes start from what it reports:
 * - its agent's tool calls (Claude Write/Edit, Codex `fileChange`), folded into the run's side-effect
 *   ledger as they stream, and what its commands name (`RunSteps`);
 * - what the daemon itself wrote into the project for it (`pixo sound add`, `pixo font add`, a finished media task),
 *   noted here, since the agent only ran a command for those.
 *
 * Kept in memory for the life of the daemon process, like the runs themselves.
 */

const MAX_RUNS = 500;
const journal = new Map<string, Set<string>>();

/** Note files the daemon wrote into a project on a run's behalf. Absolute paths. */
export function noteRunFileWrites(runId: string | null | undefined, absolutePaths: Iterable<string>): void {
  if (!runId) return;
  let files = journal.get(runId);
  if (!files) {
    if (journal.size >= MAX_RUNS) {
      const oldest = journal.keys().next().value;
      if (oldest !== undefined) journal.delete(oldest);
    }
    files = new Set();
    journal.set(runId, files);
  }
  for (const file of absolutePaths) if (file) files.add(file);
}

export function daemonFileWritesForRun(runId: string): readonly string[] {
  return [...(journal.get(runId) ?? [])];
}

/** Test-only. */
export function clearRunFileWrites(): void {
  journal.clear();
}

/** Every path a run reports writing: its tool calls' paths, then the daemon's writes for it. */
export function reportedRunFileWrites(run: { id: string; sideEffectLedger?: { writtenFilePaths?: Iterable<string> } | null }): string[] {
  return [...(run.sideEffectLedger?.writtenFilePaths ?? []), ...daemonFileWritesForRun(run.id)];
}

/**
 * The project-relative, slash-separated form of a reported path, or null when it is not inside the
 * project. A relative path is taken as relative to the project folder (the run's working folder).
 * `folders` are the project folder as given and as resolved, since a tool may report either.
 */
export function projectRelativeWritePath(folders: readonly string[], raw: string): string | null {
  if (!raw) return null;
  if (!path.isAbsolute(raw)) {
    const relative = path.normalize(raw).split(path.sep).join('/').replace(/^\.\//u, '');
    return relative && relative !== '.' && !relative.startsWith('../') && relative !== '..' ? relative : null;
  }
  for (const folder of folders) {
    const relative = path.relative(folder, raw);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) return relative.split(path.sep).join('/');
  }
  return null;
}

/** A path key that matches the file system's own idea of "the same file". */
export function writePathKey(relative: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? relative.normalize('NFC').toLowerCase() : relative;
}

/** The keys (see `writePathKey`) of the project files among `reported`. */
export function reportedWriteKeys(folders: readonly string[], reported: Iterable<string>): Set<string> {
  const keys = new Set<string>();
  for (const raw of reported) {
    const relative = projectRelativeWritePath(folders, raw);
    if (relative) keys.add(writePathKey(relative));
  }
  return keys;
}

/**
 * What a run did besides reading. A command reports no files, so a file that changed meanwhile counts
 * as the run's when the text of a step names it.
 *
 * A step that only reads is left out. An agent looks at most files of a game, and the user's own edit
 * of one of them, made at that moment, must not pass for the agent's.
 */
export interface RunSteps {
  /** The files its edits name, by call. A failed edit is taken out; one the run was stopped at stays. */
  edits: Map<string, string[]>;
  /** What those edits did, by call, as far as the agent says it. Absent for one that names several files. */
  said: Map<string, EditText>;
  /** The commands it ran and what it told its other tools. */
  texts: Set<string>;
  chars: number;
  /** The command looked at last: one that is still running is sent again with each piece of its output. */
  last?: string;
}

/** What an edit did to its file: the whole new text, texts put in place of others, or a unified diff. */
export type EditText = { content: string } | { replace: { from: string; to: string; all: boolean }[] } | { patch: string };

/** Past this no more is kept. What the rest names then counts as unknown, which an undo leaves alone. */
const MAX_STEP_CHARS = 2_000_000;
/** The same for what edits say. A file whose edits are not all known is not looked at (`alsoEdited`). */
const MAX_EDIT_CHARS = 8_000_000;
/** A longer value given to another tool is content or a prompt, not a path. */
const MAX_TOOL_VALUE_CHARS = 1_000;
const MAX_SCRIPT_BYTES = 256 * 1024;

export const createRunSteps = (): RunSteps => ({ edits: new Map(), said: new Map(), texts: new Set(), chars: 0 });

const READING_TOOL = /^(?:read|view|glob|ls|list|grep|search|notebookread|web_?(?:fetch|search)|todo(?:write|read)|askuserquestion|skill|schedule|\w*pixo_plan__plan)$/iu;

const EDITING_TOOL = /^(?:write|edit|multi_?edit|notebook_?edit|patch|apply_?patch|create_?file|str_replace\w*)$/iu;

/** Keeps what one tool event of a run can have changed: a call (`tool_in_flight` too, since it may be stopped), or its failure. */
export function noteRunStep(steps: RunSteps, event: Record<string, unknown>): void {
  const { type, id, name, input } = event;
  if (type === 'tool_result' && event.isError === true) {
    steps.edits.delete(String(event.toolUseId));
    steps.said.delete(String(event.toolUseId));
  }
  if ((type !== 'tool_use' && type !== 'tool_in_flight') || typeof name !== 'string' || READING_TOOL.test(name) || !input || typeof input !== 'object') return;
  if (EDITING_TOOL.test(name)) {
    const { file_path, filePath, notebook_path, path: plain, patchText } = input as Record<string, unknown>;
    const patched = typeof patchText === 'string' ? Array.from(patchText.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$/gmu), match => match[1]) : [];
    const files = [file_path, filePath, notebook_path, plain, ...patched].filter(file => typeof file === 'string');
    if (files.length) steps.edits.set(String(id), files);
    const said = files.length === 1 ? editText(input as Record<string, unknown>) : null;
    if (said && [...steps.said.values(), said].reduce((total, edit) => total + editChars(edit), 0) <= MAX_EDIT_CHARS) steps.said.set(String(id), said);
    return;
  }
  const command = (input as { command?: unknown }).command;
  if (typeof command === 'string') {
    if (command === steps.last) return;
    steps.last = command;
  }
  for (const text of typeof command === 'string' ? changingStatements(command) : toolValues(input)) {
    if (steps.texts.has(text) || steps.chars + text.length > MAX_STEP_CHARS) continue;
    steps.texts.add(text);
    steps.chars += text.length;
  }
}

/** From the input of Claude's Write, Edit and MultiEdit, of OpenCode's write and edit, and of a patch of Codex (normalize.ts). */
function editText(input: Record<string, unknown>): EditText | null {
  if (typeof input.content === 'string') return { content: input.content };
  if (typeof input.patch === 'string') return { patch: input.patch };
  const replace = (Array.isArray(input.edits) ? input.edits as unknown[] : [input]).map(edit => {
    const { old_string, oldString, new_string, newString, replace_all, replaceAll } = (edit ?? {}) as Record<string, unknown>;
    return { from: old_string ?? oldString, to: new_string ?? newString, all: (replace_all ?? replaceAll) === true };
  });
  const known = replace.filter((edit): edit is { from: string; to: string; all: boolean } => typeof edit.from === 'string' && typeof edit.to === 'string');
  return known.length && known.length === replace.length ? { replace: known } : null;
}

const editChars = (edit: EditText): number => 'content' in edit ? edit.content.length : 'patch' in edit ? edit.patch.length
  : edit.replace.reduce((total, { from, to }) => total + from.length + to.length, 0);

/** A command that can rewrite files without naming them: a formatter, a pattern or a walk through folders, Git putting files back. */
const REWRITES_UNNAMED = /\*[.*/]|\/\*|\bglob(?:sync)?\b|\bos\.walk\b|readdir|get-childitem|\bgci\b|\bxargs\b|\s-exec|(?<!-)\b(?:gd)?format\b|clang-format|\w*fmt\b|prettier|\bblack\b|--fix\b|--write\b|\bgit\b.*\b(?:apply|am|checkout|restore|stash|merge|pull|reset|revert|rebase|cherry-pick|switch)\b/iu;

/** What the run's edits did to each file, by key and in order, for the files of which all edits are known. */
export function knownEdits(folders: readonly string[], steps: RunSteps): Map<string, EditText[]> {
  const known = new Map<string, EditText[]>();
  const unclear = new Set<string>();
  for (const [id, files] of steps.edits) {
    const said = steps.said.get(id);
    for (const key of reportedWriteKeys(folders, files)) {
      if (said) known.set(key, [...known.get(key) ?? [], said]); else unclear.add(key);
    }
  }
  for (const key of unclear) known.delete(key);
  return known;
}

/** A pattern for one kind of file, by its ending: `art/*.import`. */
const ONE_KIND = /(?:\*\*[/\\])*\*((?:\.[\p{L}\d_]+)+)(?![\p{L}\d_.*?[{])/giu;

/** Whether a command can have rewritten `file` without naming it. */
export const rewritesUnnamedFiles = (steps: RunSteps, file: string): boolean => [...steps.texts].some(text =>
  REWRITES_UNNAMED.test(text.replace(ONE_KIND, (pattern, ending: string) => file.toLowerCase().endsWith(ending.toLowerCase()) ? pattern : ' ')));

function toolValues(input: object): string[] {
  return Object.values(input).flatMap(value => typeof value === 'string' ? (value && value.length <= MAX_TOOL_VALUE_CHARS ? [value] : [])
    : value && typeof value === 'object' ? toolValues(value) : []);
}

const READING_COMMAND = new Set(['cat', 'head', 'tail', 'less', 'more', 'nl', 'wc', 'stat', 'file', 'du', 'df', 'diff', 'cmp', 'jq', 'awk', 'sed', 'cut', 'sort', 'uniq', 'column',
  'grep', 'egrep', 'fgrep', 'rg', 'find', 'fd', 'ls', 'tree', 'which', 'where', 'locate', 'pwd', 'date', 'type', 'dir', 'gc', 'gci', 'sls', 'basename', 'dirname', 'realpath', 'readlink',
  'cd', 'pushd', 'popd', 'echo', 'printf', 'sleep', 'test', 'true', 'false', 'exit', 'select', 'where-object', 'foreach-object', 'compare-object']);
/** PowerShell's verbs that read or show, and those that only make a value: `$p = Join-Path (Get-Location) 'a.ts'` names a file for later. */
const READING_CMDLET = /^(?:(?:get|select|measure|format|sort|group|write|out)-(?!file\b)\w+|start-sleep|set-location)$/u;
const VALUE_CMDLET = /^(?:get-location|get-date|out-null|new-object|test-path|(?:join|split|resolve|convert\w*)-\w+)$/u;
const READING_GIT = /^git\s+(?:-\S+\s+(?:\S*[/\\=]\S*\s+)?)*(?:status|diff|log|show|branch|ls-files|ls-tree|rev-parse|describe|blame|cat-file|remote|grep)\b/u;
const KEYWORD = /^(?:foreach|for|if|elseif|else|while|until|do|done|then|fi|try|catch|finally|function|param|return|in|not|and|or|throw|break|continue)$/u;
const INTERPRETER = /\b(?:python3?|py|node|deno|bun|tsx|ruby|perl|php|bash|sh|zsh|pwsh|powershell)\b|PIXO_NODE_BIN/iu;
const INSTALLS_PACKAGES = /\b(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:install|i|ci|add|remove|rm|uninstall|update|up|dedupe)\b/u;
const PACKAGE_FILES = 'package.json package-lock.json pnpm-lock.yaml yarn.lock bun.lock bun.lockb';

/** The script inside `powershell -Command "…"` or `bash -lc '…'`, whose argv the agent joined with POSIX quotes. */
function shellScript(command: string): string {
  const shell = /^\s*(?:"[^"\n]*?|[^\s"'\n]*?)\b(?:powershell|pwsh|bash|zsh|sh|cmd)(?:\.exe)?"?\s+(?:[-/]\w+\s+(?:(?!-)\w+\s+)?)*?(?:-(?:command|c|lc|ilc)|\/c)\s+/iu.exec(command);
  if (!shell) return command;
  const rest = command.slice(shell[0].length).trim();
  if (!/^["']/u.test(rest)) return rest;
  let script = '';
  let quote = '';
  for (let i = 0; i < rest.length; i++) {
    const char = rest[i]!;
    if (!quote && (char === '"' || char === "'")) quote = char;
    else if (char === quote) quote = '';
    else if (char === '\\' && quote !== "'" && /["$`\\]/u.test(rest[i + 1] ?? '')) script += rest[++i];
    else script += char;
  }
  return script;
}

/** What each statement of a command says, without those that only read and the contents of files it writes. */
function changingStatements(command: string): string[] {
  const bodies: string[] = [];
  const hold = (body: string): string => `\uE000${bodies.push(body) - 1}\uE001`;
  const script = shellScript(command)
    .replace(/@(["'])[^\S\n]*\r?\n([\s\S]*?)\r?\n\1@/gu, (_all, _quote, body: string) => hold(body))
    .replace(/<<-?\s*(["']?)(\w+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\s|$)/gu, (_all, _quote, _word, rest: string, body: string) => `${hold(body)}${rest}`);
  const statements = splitStatements(script).map(({ parts, text, redirect }) => {
    const kinds = parts.map(partKind);
    return { text, redirect, kind: kinds.includes('acts') ? 'acts' : kinds.includes('reads') ? 'reads' : 'data' };
  });
  if (!statements.some(statement => statement.kind === 'acts' || statement.redirect)) return [];
  return statements.flatMap(({ text, redirect, kind }) => {
    if (kind === 'reads') return redirect ? [redirect] : [];
    // A script given to an interpreter is a step. The text of a file being written is not.
    const runs = INTERPRETER.test(kind === 'data' ? script : text);
    const said = text.replace(/\uE000(\d+)\uE001/gu, (_all, index: string) => runs ? `\n${bodies[Number(index)]}\n` : ' ').trim();
    return said ? [INSTALLS_PACKAGES.test(said) ? `${said}\n${PACKAGE_FILES}` : said] : [];
  });
}

/** Statements end at `;`, a new line, `&&` and `||` outside quotes and brackets. `parts`: where a command name can stand. */
function splitStatements(script: string): { text: string; parts: string[]; redirect: string }[] {
  const statements: { text: string; parts: string[]; redirect: string }[] = [];
  let [start, partStart, depth, quote, redirect] = [0, 0, 0, '', -1];
  let parts: string[] = [];
  const endPart = (at: number): void => { parts.push(script.slice(partStart, at)); partStart = at + 1; };
  for (let i = 0; i <= script.length; i++) {
    const char = script[i] ?? '\n';
    const last = i === script.length;
    if (!last) {
      if ((char === '\\' || char === '`') && quote !== "'" && /["'`$]/u.test(script[i + 1] ?? '')) { i++; continue; }
      if (quote) { if (char === quote) quote = ''; continue; }
      if (char === '"' || char === "'") { quote = char; continue; }
    }
    const pair = script.slice(i, i + 2);
    if (last || (depth <= 0 && (char === ';' || char === '\n' || pair === '&&' || pair === '||'))) {
      endPart(i);
      const text = script.slice(start, i).trim();
      if (text) statements.push({ text, parts, redirect: redirect < 0 ? '' : script.slice(redirect, i).trim() });
      if (pair === '&&' || pair === '||') i++;
      [start, partStart, depth, redirect, parts] = [i + 1, i + 1, 0, -1, []];
    } else if (';\n|(){}'.includes(char)) {
      endPart(i);
      depth += '({'.includes(char) ? 1 : ')}'.includes(char) ? -1 : 0;
    } else if (char === '&' && !/[>&]/u.test(script[i - 1] ?? '')) {
      endPart(i);
      // PowerShell runs what follows, also when that is a variable.
      partStart = i;
    } else if (char === '>' && redirect < 0 && !/[-=>]/u.test(script[i - 1] ?? '') && !/^>{1,2}\s*(?:&|=|\$null\b|\/dev\/null\b|nul\b)/iu.test(script.slice(i, i + 16))) redirect = i;
  }
  return statements;
}

function partKind(part: string): 'acts' | 'reads' | 'data' {
  const text = part.trim().replace(/^(?:\$[\w:]+\s*\+?=\s*)+/u, '').replace(/^(?:(?:[A-Z_][A-Z\d_]*=\S*|sudo|env|command|nohup|time|exec)\s+)+/u, '');
  if (/^&\s*\S/u.test(text)) return partKind(text.slice(1)) === 'reads' ? 'reads' : 'acts';
  // "$NODE" script.mjs runs something, while `$file in …`, `$text -replace …` and `$x = …` do not.
  if (/^"?\$\{?[\w:]+\}?"?\s+(?!in\b|-[a-z]{2,}\b|[-+=*/<>!,])\S/iu.test(text)) return 'acts';
  const io = /^\[(?:System\.)?IO\.\w+\]::(\w+)/iu.exec(text);
  if (io) return /^(?:Write|Append|Create|Delete|Move|Copy|Replace)/iu.test(io[1]!) ? 'acts' : 'reads';
  if (/^[$\w.\]:[]*\.(?:Save|Write\w*|Delete|MoveTo|CopyTo)$/iu.test(text)) return 'acts';
  const head = /^[\w./\\:-]+/u.exec(text)?.[0].toLowerCase().replace(/^.*[/\\]/u, '').replace(/\.(?:exe|cmd|ps1)$/u, '') ?? '';
  if (!/^[a-z.]/u.test(head) || KEYWORD.test(head) || VALUE_CMDLET.test(head)) return 'data';
  if (head === 'git') return READING_GIT.test(text) ? 'reads' : 'acts';
  if (/^(?:sed|perl)$/u.test(head)) return /\s(?:-[a-z]*i|--in-place)/iu.test(text) || head === 'perl' ? 'acts' : 'reads';
  if (head === 'find') return /\s-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)\b/u.test(text) ? 'acts' : 'reads';
  return READING_COMMAND.has(head) || READING_CMDLET.test(head) ? 'reads' : 'acts';
}

/** Commands and calls that take whole folders: naming a folder or a pattern then names what is in it. */
const MOVES_FOLDERS = /\b(?:rm|rmdir|rd|del|erase|ri|mv|move|mi|ren|cp|copy|xcopy|robocopy|clean|checkout|restore|(?:remove|move|copy|rename)-item|rmtree|copytree|unlink|rmSync|cpSync|renameSync|unlinkSync|delete)\b/iu;
const RUNS_AS_SCRIPT = /\.(?:[cm]?[jt]s|py|ps1|sh|bat|cmd|rb|gd|cs|lua)$/iu;
/** An engine writes these beside a file it imports: `.import`, `.uid` and `.meta`, which can also hold the user's choices for it. */
const ENGINE_COMPANION = /\.(?:import|uid|meta)$/iu;
/** Godot compiles these from a table, one for each language: `ui.en.translation` from `ui.csv`. */
const ENGINE_COMPILED = /\.[^./]+\.translation$/iu;

/** The file that an engine made `file` from, by its name. It belongs to whoever that one belongs to. `compiled`: nothing in it is anybody's own. */
export function engineSource(file: string): { path: string; compiled: boolean } | null {
  if (ENGINE_COMPANION.test(file)) return { path: file.replace(ENGINE_COMPANION, ''), compiled: false };
  return ENGINE_COMPILED.test(file) ? { path: file.replace(ENGINE_COMPILED, '.csv'), compiled: true } : null;
}
const WORDS = /[^\p{L}\p{N}_.-]+|\.(?![\p{L}\p{N}_])/u;

/**
 * The files among `changes` that a step names, as keys (see `writePathKey`): by path or by name in a
 * command, by its folder or a pattern when the command deletes or moves, or inside a script the run
 * both wrote (`written`) and ran. What an engine makes of a file goes with that file, and when a run
 * before this one wrote it (`earlier`), the engine has only now come to it.
 */
export async function filesNamedInSteps(folders: readonly string[], changes: readonly CheckpointFileChange[], written: ReadonlySet<string>, steps: RunSteps, earlier: ReadonlySet<string> = new Set()): Promise<Set<string>> {
  const texts = [...steps.texts].map(stepKey);
  const words = new Set(texts.flatMap(text => text.split(WORDS)));
  for (const { path: file, status } of changes) {
    const key = stepKey(file);
    if (status === 'deleted' || !RUNS_AS_SCRIPT.test(file) || !words.has(path.posix.basename(key)) || !(written.has(key) || texts.some(text => names(text, key, folders)))) continue;
    const source = await scriptText(path.join(folders[0]!, file));
    if (source) { texts.push(stepKey(source)); for (const word of stepKey(source).split(WORDS)) words.add(word); }
  }
  const moving = texts.filter(text => MOVES_FOLDERS.test(text));
  const patterns = moving.flatMap(folderPatterns);
  const folderNamed = new Map<string, boolean>();
  const inNamedFolder = (key: string): boolean => {
    for (let folder = path.posix.dirname(key); folder !== '.'; folder = path.posix.dirname(folder)) {
      let named = folderNamed.get(folder);
      if (named === undefined) folderNamed.set(folder, named = moving.some(text => names(text, folder, folders)));
      if (named) return true;
    }
    return false;
  };
  const isNamed = (key: string, status: CheckpointFileChange['status']): boolean =>
    path.posix.basename(key).split(WORDS).every(word => !word || words.has(word)) && texts.some(text => names(text, key, folders))
    || status !== 'modified' && (inNamedFolder(key) || patterns.some(pattern => pattern.test(`/${key}`)));
  const named = new Set<string>();
  for (const { path: file, status } of changes) {
    const key = stepKey(file);
    const source = engineSource(key);
    if (isNamed(key, status) || (source && (written.has(source.path) || isNamed(source.path, status)
      || (earlier.has(source.path) && (source.compiled || status === 'added'))))) named.add(writePathKey(file));
  }
  return named;
}

const stepKey = (text: string): string => writePathKey(text.replace(/\\+/gu, '/'));

async function scriptText(file: string): Promise<string> {
  try { return (await stat(file)).size <= MAX_SCRIPT_BYTES ? await readFile(file, 'utf8') : ''; } catch { return ''; }
}

/** Whether `text` has `key`, or its name with as much of the folders before it as the text gives. */
function names(text: string, key: string, folders: readonly string[]): boolean {
  const name = path.posix.basename(key);
  const parents = key.split('/').slice(0, -1).reverse();
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (/^(?:[\p{L}\p{N}_-]|\.[\p{L}\p{N}_]|\/(?!\*{0,2}(?:$|[\s"'`;,)])))/u.test(text.slice(at + name.length, at + name.length + 4))) continue;
    if (/[\p{L}\p{N}_.-]/u.test(text[at - 1] ?? ' ')) continue;
    if (text[at - 1] !== '/') return true;
    const given = /[^\s"'`=,;(){}<>|]*$/u.exec(text.slice(Math.max(0, at - 1_000), at - 1))![0].split('/').reverse();
    const differs = given.findIndex((folder, index) => folder !== parents[index]);
    if (differs < 0) return true;
    // `./`, `../`, a variable and a pattern say nothing more. Otherwise only the project's own folder may stand before.
    const next = given[differs]!;
    if (/^\.{1,2}$|[$*%]|^$/u.test(next) || (differs === parents.length && folders.some(folder => next === writePathKey(path.basename(folder))))) return true;
  }
  return false;
}

function folderPatterns(text: string): RegExp[] {
  return (text.match(/[^\s"'`=,;(){}<>|]*\*[^\s"'`=,;(){}<>|]*/gu) ?? []).filter(pattern => /[\p{L}\p{N}]/u.test(pattern)).map(pattern => new RegExp(
    `/${pattern.replace(/^(?:\.\/|\/)+/u, '').replace(/[.+?^$[\]\\]/gu, '\\$&').replace(/\*+/gu, stars => stars.length > 1 ? '.*' : '[^/]*')}$`, 'u'));
}
