import { chmod, writeFile } from 'node:fs/promises';

/**
 * Makes a Node script startable as an agent program, and returns the path to start.
 *
 * Windows ignores the `#!` line. A fake it cannot start is not just a failing test: the
 * daemon then goes on to look for the next program on the machine.
 */
export async function startableAgent(script: string): Promise<string> {
  await chmod(script, 0o755);
  if (process.platform !== 'win32') return script;
  const command = `${script}.cmd`;
  await writeFile(command, `@"${process.execPath}" "${script}" %*\r\n`);
  return command;
}
