import { execFile } from 'node:child_process';

export type ProjectGitRunner = (args: string[], input?: string) => Promise<string>;

function projectGitEnv(index: string | undefined, objects?: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[name];
  Object.assign(env, {
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'OpenPixo', GIT_AUTHOR_EMAIL: 'openpixo@local.invalid',
    GIT_COMMITTER_NAME: 'OpenPixo', GIT_COMMITTER_EMAIL: 'openpixo@local.invalid',
    ...(index ? { GIT_INDEX_FILE: index } : {}),
    ...(objects ? { GIT_OBJECT_DIRECTORY: objects } : {}),
  });
  return env;
}

/**
 * Also for a game's own repository, whatever the user's settings: deep asset paths past Windows'
 * 260 characters, no per-file line-ending warnings (thousands on a game, and `safecrlf=true` would
 * refuse the snapshot outright), and no file monitor deciding from an index extension what changed.
 * None of these changes what is recorded.
 */
const PROJECT_GIT_CONFIG = [
  '-c', 'core.splitIndex=false', '-c', 'core.sparseCheckout=false', '-c', 'index.sparse=false',
  '-c', 'commit.gpgSign=false', '-c', 'core.longpaths=true', '-c', 'core.safecrlf=false', '-c', 'core.fsmonitor=false',
];

const PROJECT_GIT_TIMEOUT_MS = 30_000;

/**
 * `gitDir` keeps the repository outside the project: the folder is only its work tree. `objects` is
 * a throwaway folder Git writes into instead of the repository's own, not worth compressing.
 */
function projectGitArgs(folder: string, args: string[], gitDir: string | undefined, objects: string | undefined): string[] {
  return [...PROJECT_GIT_CONFIG, ...(objects ? ['-c', 'core.looseCompression=0'] : []), ...(gitDir ? [`--git-dir=${gitDir}`, `--work-tree=${folder}`] : []), ...args];
}

/** A project's Git process cannot inherit a shell integration's alternate worktree or index. */
export function runProjectGit(folder: string, args: string[], options: { index?: string | undefined; input?: string | Buffer | undefined; signal?: AbortSignal | undefined; gitDir?: string | undefined; objects?: string | undefined; timeoutMs?: number | undefined } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', projectGitArgs(folder, args, options.gitDir, options.objects), { cwd: folder, env: projectGitEnv(options.index, options.objects), windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
      timeout: options.timeoutMs ?? PROJECT_GIT_TIMEOUT_MS, signal: options.signal }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr })); else resolve(stdout);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
  });
}

/** Same isolation as `runProjectGit`, for output that must stay bytes (blob contents). */
export function runProjectGitBytes(folder: string, args: string[], options: { maxBuffer: number; input?: string | undefined; signal?: AbortSignal | undefined; gitDir?: string | undefined; objects?: string | undefined }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', projectGitArgs(folder, args, options.gitDir, options.objects), { cwd: folder, env: projectGitEnv(undefined, options.objects), windowsHide: true, encoding: 'buffer',
      maxBuffer: options.maxBuffer, timeout: PROJECT_GIT_TIMEOUT_MS, signal: options.signal }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr: stderr.toString('utf8') })); else resolve(stdout);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
  });
}

/**
 * Files named like a Windows device, alone or with an extension, and folders of that name. Git for
 * Windows cannot read them, and one is enough to fail `git add -A` for the whole project. An agent
 * makes one with `command > nul` in Git Bash. On other systems these are names like any other.
 */
export const DEVICE_NAME_EXCLUSIONS = process.platform !== 'win32' ? []
  : ['con', 'prn', 'aux', 'nul', 'com[1-9]', 'lpt[0-9]'].flatMap(name => [name, `${name}.*`])
    .flatMap(name => [`:(exclude,icase,glob)**/${name}`, `:(exclude,icase,glob)**/${name}/**`]);

/** Initialize HEAD/index only after explicit project creation or version-protection opt-in. No hooks run. */
export async function initializeProjectGit(runGit: ProjectGitRunner, message: string): Promise<void> {
  await runGit(['init', '--quiet']);
  await runGit(['add', '-A', '--', '.', ...DEVICE_NAME_EXCLUSIONS]);
  const tree = (await runGit(['write-tree'])).trim();
  const commit = (await runGit(['commit-tree', tree], message + '\n')).trim();
  await runGit(['update-ref', 'HEAD', commit, '']);
}
