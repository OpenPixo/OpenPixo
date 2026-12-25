import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { writePrivateFileAtomic } from '../storage/private-file.js';

const PORT_PROBE_TIMEOUT_MS = 1000;
/** Below every system's range for passing connections, which could hold a remembered port by chance. */
const FIRST_PORT = 20_000;
const LAST_PORT = 31_999;
const NEW_PORT_TRIES = 50;

/** Whether a server on this computer listens on `port`. Nothing is sent to it. */
export async function isListening(port: number): Promise<boolean> {
  const answers = await new Promise<boolean>(resolve => {
    const socket = connect({ port, host: '127.0.0.1' });
    const settle = (open: boolean) => { socket.destroy(); resolve(open); };
    socket.setTimeout(PORT_PROBE_TIMEOUT_MS, () => settle(false));
    socket.once('connect', () => settle(true));
    socket.once('error', () => settle(false));
  });
  if (answers) return true;
  // Vite's `localhost` is often `::1` alone, and some VPNs block every connection to that address.
  // Whether the port is taken there can be asked without connecting.
  return new Promise(resolve => {
    const server = createServer();
    server.once('error', error => resolve((error as NodeJS.ErrnoException).code === 'EADDRINUSE'));
    server.listen(port, '::1', () => server.close(() => resolve(false)));
  });
}

export async function loopbackPort(port = 0): Promise<number> {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a local game port')); return; }
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

/** Windows also keeps some ports for itself, which only shows when one is asked for. */
const isFree = (port: number) => loopbackPort(port).then(async () => !await isListening(port), () => false);

export interface GameRunPort {
  port: number;
  /** The port the project's game is usually opened on, when another program has it now. */
  usualTaken: number | undefined;
}

/**
 * The ports each project's game is opened on. A browser keeps a game's saves and best scores for
 * its address, port included, so a run gets the port of the last one. Two games made from one
 * starter save under the same names, so a port is never given to a second project, not even
 * once the first is deleted.
 */
export class GameRunPorts {
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  /** One at a time, so that two games starting together cannot get one port. */
  take(projectId: string): Promise<GameRunPort> {
    const choice = this.turn.then(() => this.choose(projectId));
    this.turn = choice.catch(() => {});
    return choice;
  }

  private async choose(projectId: string): Promise<GameRunPort> {
    const projects = await this.read();
    const own = projects?.get(projectId) ?? [];
    const at = (port: number): GameRunPort => ({ port, usualTaken: port === own[0] ? undefined : own[0] });
    // In the order they were first used: a game that had to move comes back to its saves.
    for (const port of own) if (await isFree(port)) return at(port);
    // Without the list a new port could be another game's, so this run gets a passing one.
    if (!projects) return at(await loopbackPort());
    const taken = new Set([...projects.values()].flat());
    for (let tries = 0; tries < NEW_PORT_TRIES; tries += 1) {
      const port = randomInt(FIRST_PORT, LAST_PORT + 1);
      if (taken.has(port) || !await isFree(port)) continue;
      projects.set(projectId, [...own, port]);
      await writePrivateFileAtomic(this.file, `${JSON.stringify(Object.fromEntries(projects))}\n`)
        .catch(error => console.warn('[game-run] could not remember the port of a game', { projectId, error }));
      return at(port);
    }
    return at(await loopbackPort());
  }

  /** Null when the list is there but cannot be read now. A damaged one starts over. */
  private async read(): Promise<Map<string, number[]> | null> {
    let text: string;
    try { text = await readFile(this.file, 'utf8'); }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? new Map() : null; }
    try {
      const value = JSON.parse(text) as unknown;
      if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map();
      return new Map(Object.entries(value).map(([id, ports]) => [id, Array.isArray(ports)
        ? ports.filter((port): port is number => Number.isInteger(port) && port > 0 && port < 65_536) : []]));
    } catch { return new Map(); }
  }
}
