/**
 * Keeps tests away from the agent programs and paid keys on the machine they run on.
 *
 * A daemon looks for agents on PATH, in the tool folders under the home folder, in
 * `*_BIN` settings and beside its packaged resources, and it looks again when it
 * retries. So a test needs every one of those closed, not only a stand-in in front.
 */
import { copyFileSync, linkSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Every program a runtime in the daemon's registry can start. */
export const AGENT_PROGRAMS: ReadonlySet<string> = new Set([
  "agy", "claude", "codex", "openclaude", "opencode", "opencode-cli",
]);

/** Settings that name an agent program, a folder with a bundled one, or where an agent sends its requests. */
const AGENT_SETTINGS = new Set([
  "AGY_BIN", "CLAUDE_BIN", "CODEX_BIN", "OPENCODE_BIN", "PIXO_RESOURCE_ROOT",
  // A shell that an agent opened has these set to the agent's own provider.
  "ANTHROPIC_BASE_URL", "OPENAI_BASE_URL",
]);
const PROVIDER_KEY = /(?:^|_)(?:API_KEY|API_TOKEN|AUTH_TOKEN|OAUTH_TOKEN|FAL_KEY|PROVIDER_KEY)$/u;

/** Whether tests must not inherit this environment variable. */
export function reachesAgentOrProvider(name: string): boolean {
  const upper = name.toUpperCase();
  return AGENT_SETTINGS.has(upper) || PROVIDER_KEY.test(upper);
}

const isAgentProgram = (file: string): boolean =>
  AGENT_PROGRAMS.has(file.toLowerCase().replace(/\.(?:bat|cmd|com|exe|ps1)$/u, ""));

/**
 * Closes every way from `env` to an agent program, a provider key or the user's own Codex
 * settings. The other tools on PATH stay. `scratch` is a folder of the caller's own, which
 * it also deletes.
 *
 * A test that needs an agent puts the folder of its stand-in in front of PATH, or names
 * the stand-in in a `*_BIN` setting, after this ran.
 */
export function isolateFromAgents(env: NodeJS.ProcessEnv, scratch: string): void {
  // A copied Windows environment can spell it `Path`, and setting `PATH` would add a second one.
  const pathNames = Object.keys(env).filter((name) => name.toUpperCase() === "PATH");
  const folders = pathNames.flatMap((name) => env[name]?.split(path.delimiter) ?? []);
  for (const name of [...pathNames, ...Object.keys(env).filter(reachesAgentOrProvider)]) delete env[name];

  env.PATH = [...new Set(folders)]
    .filter((folder) => path.isAbsolute(folder))
    .flatMap((folder, index) => withoutAgentPrograms(folder, path.join(scratch, `tools-${index}`)))
    .join(path.delimiter);
  env.PIXO_AGENT_HOME = path.join(scratch, "agent-home");
  // A daemon can repair the settings file of the Codex it starts, stand-in or not.
  env.CODEX_HOME = path.join(scratch, "codex-home");
  for (const folder of [env.PIXO_AGENT_HOME, env.CODEX_HOME]) mkdirSync(folder, { recursive: true });
}

/**
 * The folder itself, or a stand-in for it when an agent lives there. Leaving the folder
 * out would also take `node` or `git` away: npm and Homebrew install agents beside them.
 */
function withoutAgentPrograms(folder: string, replacement: string): string[] {
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch {
    return [];
  }
  if (!files.some(isAgentProgram)) return [folder];
  mkdirSync(replacement, { recursive: true });
  for (const file of files) {
    if (!isAgentProgram(file)) linkTool(path.join(folder, file), path.join(replacement, file));
  }
  return [replacement];
}

function linkTool(tool: string, link: string): void {
  if (process.platform !== "win32") return symlinkSync(tool, link);
  // Windows needs extra rights for symbolic links. A command script finds its own files
  // next to itself, so it is called where it is.
  if (/\.(?:bat|cmd)$/iu.test(tool)) return writeFileSync(link, `@"${tool}" %*\r\n`);
  if (!/\.exe$/iu.test(tool)) return;
  try {
    linkSync(tool, link);
  } catch {
    // Another drive, or a folder the user may not change. Tests cannot do without node.
    if (path.resolve(tool) === path.resolve(process.execPath)) copyFileSync(tool, link);
  }
}
