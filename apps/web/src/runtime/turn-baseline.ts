/**
 * The files a turn starts from: what the end-of-turn diff treats as already there.
 *
 * A turn can start before the page has ever loaded the project's file list: the
 * new-game dialog creates the project and its kickoff turn starts at once. Taken from
 * that empty list, the baseline made every starter file look made by the first,
 * read-only planning turn (「改了 7 个文件」, 2026-11-10 beginner audit).
 *
 * So an empty list is never taken at its word: the baseline is filled from a fresh load,
 * and `ready` settles once it is. The caller cannot tell the two empties apart, since the
 * list it holds may be a render older than the one that arrived (37 files counted as made,
 * 2026-12-29). A folder that really is empty costs one read. The end-of-turn diff awaits
 * `ready`; nothing at the start of a turn waits. The load answers long before an agent
 * writes its first file.
 */
export interface TurnStartBaseline {
  /** The names, in a list a message can keep. Filled in place when the load returns. */
  names: string[];
  set: Set<string>;
  ready: Promise<void>;
}

export function turnStartBaseline(
  loadedFiles: readonly { name: string }[],
  load: () => Promise<readonly { name: string }[]>,
): TurnStartBaseline {
  const names = loadedFiles.map(file => file.name);
  const set = new Set(names);
  const ready = names.length > 0 ? Promise.resolve() : load().then(files => {
    for (const file of files) {
      if (set.has(file.name)) continue;
      set.add(file.name);
      names.push(file.name);
    }
  }, () => { /* A failed load is not an empty folder: keep what we had. */ });
  return { names, set, ready };
}
