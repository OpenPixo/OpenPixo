import type { EngineCommand, EngineProfile, GameInstallDepsResult } from '@openpixo/contracts';
import { gameCommandScript, gameDependenciesInstalled, lastScriptCommand, prepareGameDependencyInstall, resolveGameCommandDirectory } from '../game/install-deps.js';
import { executeGameProcess, GameCommandTimeout } from '../game/verify-process.js';

const BUILD_TIMEOUT_MS = 300_000;
const OUTPUT_TAIL_BYTES = 4096;

export class PublishBuildError extends Error {
  /** `packagesMissing`: the game could not be built yet. Run installs its packages or says why it cannot. */
  constructor(message: string, readonly packagesMissing = false) { super(message); }
}

export interface ProjectBuildInput {
  profile: EngineProfile;
  projectDir: string;
  resolveTool: (id: string) => string | null | Promise<string | null>;
  /** What the user does after fixing a failure; publishing and exporting share this build. */
  retry?: string;
  /** The build must also play from a subfolder of a site, as itch.io serves an uploaded ZIP. */
  relativePaths?: boolean;
  /** Installs missing packages the way Run does. An agent installs them itself, inside its sandbox. */
  installPackages?: (() => Promise<GameInstallDepsResult>) | undefined;
  stillHolds?: () => boolean;
}

/** Vite asks for a game's files at the top of the site unless it is told otherwise. */
async function relativePathArgs(cwd: string, command: EngineCommand, packageManager: string): Promise<string[]> {
  const last = lastScriptCommand(await gameCommandScript(cwd, command));
  if (!/^vite\s+build(?:\s|$)/u.test(last) || /\s--base(?:[\s=]|$)/u.test(last)) return [];
  return [...(packageManager === 'npm' && !command.argv.includes('--') ? ['--'] : []), '--base', './'];
}

/** The end of what a tool printed, without its colours. */
const outputText = (output: string) => output.slice(-OUTPUT_TAIL_BYTES).replace(/\x1b\[[0-9;]*m/gu, '').trim();

/**
 * Runs the project's own build script. A static project without one has nothing to
 * do. The daemon calls this for the creator; the CLI calls it for an agent, so the
 * project's commands stay inside the agent's sandbox.
 */
export async function runProjectBuild({ profile, projectDir, resolveTool, retry = 'publish again', relativePaths, installPackages, stillHolds }: ProjectBuildInput): Promise<void> {
  const command = profile.commands.build;
  if (!command?.argv[0]) return;
  const cwd = await resolveGameCommandDirectory(projectDir, command.cwd);
  const plan = await prepareGameDependencyInstall(cwd, resolveTool);
  if (plan.reasonCode || !plan.executable || !plan.packageManager) throw new PublishBuildError(plan.message ?? 'The tools this game builds with are missing.', true);
  const checkApproval = () => {
    if (stillHolds && !stillHolds()) throw new PublishBuildError('The approval changed. Review the game and try again.');
  };
  if (!await gameDependenciesInstalled(cwd)) {
    checkApproval();
    const install = await installPackages?.();
    if (install?.status !== 'installed') {
      throw new PublishBuildError(`The game's packages are not installed. Press Run once, or run ${plan.installCommand} in the game folder, then ${retry}.${install?.logTail ? `\n${outputText(install.logTail)}` : ''}`, true);
    }
  }
  let tail = Buffer.alloc(0);
  const fail = (reason: string) => {
    const output = outputText(tail.toString('utf8'));
    return new PublishBuildError(`${reason}${output ? `\n${output}` : ''}`);
  };
  let exitCode: number | null;
  try {
    ({ exitCode } = await executeGameProcess({ projectDir, command: { ...command, timeoutMs: BUILD_TIMEOUT_MS },
      executable: plan.executable, argv: [plan.packageManager, ...command.argv.slice(1), ...(relativePaths ? await relativePathArgs(cwd, command, plan.packageManager) : [])],
      beforeSpawn: checkApproval,
      output: chunk => { tail = Buffer.concat([tail, chunk]).subarray(-OUTPUT_TAIL_BYTES); } }));
  } catch (error) {
    if (error instanceof PublishBuildError) throw error;
    throw fail(error instanceof GameCommandTimeout ? 'The build took too long and was stopped.' : 'The build could not start.');
  }
  if (exitCode !== 0) throw fail(`The game failed to build. Fix the errors below, then ${retry}.`);
}
