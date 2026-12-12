import { createHash, randomBytes } from 'node:crypto';
import { lstat, rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * Where the isometric kit keeps a layout's images and data: daemon data, never the user's
 * project, so a layout does not show in the files panel, the asset index, checkpoints or an
 * export. One folder per project under the data root (`RUNTIME_DATA_DIR`, see
 * docs/daemon-data-directory.md), named by a hash of the project id like the game-verify store,
 * and one folder per layout in it named by the layout's handle.
 */
export function isoWorkDir(dataRoot: string, projectId: string): string {
  return path.resolve(dataRoot, 'asset-work', createHash('sha256').update(projectId).digest('hex'));
}

export async function removeIsoWork(dataRoot: string, projectId: string): Promise<void> {
  await rm(isoWorkDir(dataRoot, projectId), { recursive: true, force: true });
}

/** A layout's handle as agents pass it: `ref:` and 12 hex digits. */
export const ISO_REF = /^ref:([0-9a-f]{12})$/u;

/** File names inside a layout's folder. */
export const ISO_FILES = { image: 'image.png', map: 'map.png', data: 'layout.json' } as const;
/** A check image `iso cut` writes into the layout's folder. */
export const ISO_CHECK_FILE = /^check-[0-9a-f]{8}\.png$/u;

export function newIsoRef(): { ref: string; id: string } {
  const id = randomBytes(6).toString('hex');
  return { ref: `ref:${id}`, id };
}

/** The folder of the layout a handle names; throws on anything that is not a handle. */
export function isoRefDir(workDir: string, ref: unknown): string {
  const match = typeof ref === 'string' ? ISO_REF.exec(ref.trim()) : null;
  if (!match) throw new Error('Not a layout handle (ref:…) from `iso layout`');
  return path.join(workDir, match[1]!);
}

/** A regular file of a layout, never a link; throws ENOENT-like errors as plain messages. */
export async function isoRefFile(workDir: string, ref: unknown, name: string): Promise<string> {
  const file = path.join(isoRefDir(workDir, ref), name);
  let info;
  try { info = await lstat(file); } catch { throw new Error(`No layout ${String(ref)} in this project; run iso layout again`); }
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`No layout ${String(ref)} in this project; run iso layout again`);
  return file;
}

/**
 * An image path an agent may open from a project's work folder: a layout image or a check image,
 * given as the absolute path a report printed. Null for anything else.
 */
export function isoViewableFile(workDir: string, absolute: string): string | null {
  const relative = path.relative(workDir, path.resolve(absolute));
  const parts = relative.split(path.sep);
  if (parts.length !== 2 || !/^[0-9a-f]{12}$/u.test(parts[0]!)) return null;
  if (parts[1] !== ISO_FILES.image && !ISO_CHECK_FILE.test(parts[1]!)) return null;
  return path.join(workDir, parts[0]!, parts[1]!);
}
