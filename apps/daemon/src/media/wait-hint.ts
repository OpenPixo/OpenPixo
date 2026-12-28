/**
 * What `media generate` and `media wait` print when a task is still running at the end of
 * their wait: the one command that continues it, in a form the agent's shell can run.
 *
 * On Windows an agent's shell may be PowerShell (OpenCode's and Codex's are), which cannot
 * parse the bash form, so both forms are named there. The wait blocks until the file is
 * written, which is why the message also says not to list the folder: an agent that cannot
 * run the wait polls with `dir`, and the loop guard stops the run (2026-12-11 hosted run).
 */
export function mediaStillRunningMessage(input: {
  /** One task, or several separated by spaces. */
  taskId: string;
  /** Progress lines already printed. Left out when several tasks are waited for. */
  since?: number;
  elapsedSeconds: number;
  stillRunningExitCode: number;
  platform: NodeJS.Platform;
}): string {
  const args = `media wait ${input.taskId}${input.since === undefined ? '' : ` --since ${input.since}`}`;
  const bash = `\`"$PIXO_NODE_BIN" "$PIXO_BIN" ${args}\``;
  const command = input.platform === 'win32'
    ? `${bash} (PowerShell: \`& $env:PIXO_NODE_BIN $env:PIXO_BIN ${args}\`)`
    : bash;
  const status = input.stillRunningExitCode === 0
    ? 'This is a successful queued/running handoff, not a failure.'
    : `exit code ${input.stillRunningExitCode} = still running.`;
  return `task ${input.taskId} still running after ${input.elapsedSeconds}s. ` +
    `Run ${command} to continue in an agent runtime (${status}). ` +
    'It blocks until the file is written, up to 2 minutes, then hands off again the same way; ' +
    'do not list or poll the output folder instead. Name every task you wait for in that one command.';
}
