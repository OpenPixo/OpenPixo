import { onlyLooksDiffer, type GameVerifyResult } from '@openpixo/contracts';
import { gameChangedSince } from './changed-since.js';

/** The AI started the game and looked at it, and it worked and had its pictures. A server that only starts has shown nothing. */
function ranWell(result: GameVerifyResult): boolean {
  const run = result.steps.find(({ name }) => name === 'run');
  if (!run || result.frozen || !result.screenshots.length || result.drawing?.some(({ kind }) => kind === 'missing-picture')) return false;
  return (run.status === 'passed' && (!result.playtest || result.status === 'passed')) || onlyLooksDiffer(result);
}

/**
 * Whether the files of a game are in the middle of an AI's change (`GameRunStatus.midChange`). What a running game serves is
 * always what lies on the disk now, and no look at the files says whether that is a game: on 2027-01-01 a new file loaded all
 * pictures, nothing started it yet, and every file fitted every other. So while an AI works, the game is whole only as its turn
 * found it or as the AI last ran it. Once no AI works, what is there is what the user has.
 */
export class GameMidChange {
  /** Per project: the game was whole with everything written until then. */
  private readonly wholeAt = new Map<string, number>();
  /** Per project: a file is newer than this. It stays so, and nobody has to look through the files again. */
  private readonly changedSince = new Map<string, number>();

  constructor(private readonly runs: { list: (filter: { projectId: string; status: 'active' }) => readonly { createdAt: number; waitsForTurn?: boolean; turnBeganAt?: number }[] },
    private readonly folder: (projectId: string) => string | null) {}

  async is(projectId: string): Promise<boolean> {
    const working = this.runs.list({ projectId, status: 'active' }).filter(({ waitsForTurn }) => !waitsForTurn);
    const folder = working.length ? this.folder(projectId) : null;
    if (!folder) return false;
    const since = Math.max(this.wholeAt.get(projectId) ?? 0, Math.min(...working.map(({ createdAt, turnBeganAt }) => turnBeganAt ?? createdAt)));
    if (this.changedSince.get(projectId) === since) return true;
    if (!await gameChangedSince(folder, since)) return false;
    this.changedSince.set(projectId, since);
    return true;
  }

  /** An AI has checked the game. What it wrote while the game ran is not what it saw. */
  checked(projectId: string, result: GameVerifyResult): void {
    if (ranWell(result)) this.whole(projectId, Date.now() - result.steps.find(({ name }) => name === 'run')!.durationMs);
  }

  /** The files get the time `at` so that a dev server reads them again (`GameRunManager.refresh`), which changes nothing in them. */
  async readAgain(projectId: string, at: Date): Promise<void> {
    // A file's time comes back from the disk with a fraction.
    if (!await this.is(projectId)) this.whole(projectId, at.getTime() + 1);
  }

  /** What the user saves while an AI works is theirs: a value they tune is shown at once. */
  async byUser<T>(projectId: string, save: () => Promise<T>): Promise<T> {
    const half = await this.is(projectId);
    try { return await save(); } finally { if (!half) this.whole(projectId, Date.now() + 1); }
  }

  private whole(projectId: string, at: number): void {
    this.wholeAt.set(projectId, Math.max(at, this.wholeAt.get(projectId) ?? 0));
  }
}
