/**
 * A picture dropped on the Tools page (工具) on its way to the tool the user picked for it.
 * The tool's page reads it when it opens and lets it go once it has used it; a picture
 * nobody uses is dropped after a minute, so an old drop never turns up in a tool opened later.
 * Reading does not take it, so a page that mounts twice (React's strict mode) still finds it.
 */
const KEEP_MS = 60_000;

let handed: { file: File; to: string; at: number } | null = null;

/** Keeps `file` for the page `to` names: a tool's id, or `motion` for 动态角色. */
export function handOffPicture(file: File, to: string): void {
  handed = { file, to, at: Date.now() };
}

/** The picture handed to `to`; null when there is none or it is too old. */
export function handedPicture(to: string): File | null {
  if (!handed || handed.to !== to) return null;
  if (Date.now() - handed.at > KEEP_MS) { handed = null; return null; }
  return handed.file;
}

/** The page used `file`: it is not handed again. */
export function letGoOfPicture(file: File): void {
  if (handed?.file === file) handed = null;
}

/** For tests. */
export function resetHandedPictureForTests(): void { handed = null; }
