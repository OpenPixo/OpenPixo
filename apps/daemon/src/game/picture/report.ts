/** What the agent should change in its list, the most important first. One line for each part. */
export class PictureReport {
  readonly #found = new Map<string, { rank: number; text: string }>();
  warn(rank: number, id: string, action: string): void {
    const before = this.#found.get(id);
    if (!before || rank > before.rank) this.#found.set(id, { rank, text: `${id}: ${action}.` });
  }
  lines(most = 8): string[] { return [...this.#found.values()].sort((a, b) => b.rank - a.rank).slice(0, most).map(line => line.text); }
}
