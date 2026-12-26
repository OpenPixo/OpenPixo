import { readdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/** Where finished screens the user gave and layout images are kept. */
const FOLDERS = ['references', 'concept'];
const PICTURE = /\.(?:png|jpe?g|webp)$/iu;
const MAX_SCANNED = 60;

/**
 * Pictures of the project that have the shape and size of a whole screen. A plan that names none of
 * them compares nothing: twelve given screens stayed unnoticed for a whole game (弹弓小巫师 run, 2026-12-26).
 */
export async function screenSizedPictures(projectDir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (folder: string, depth: number): Promise<void> => {
    const entries = await readdir(path.join(projectDir, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      if (files.length >= MAX_SCANNED) return;
      const name = `${folder}/${entry.name}`;
      if (entry.isDirectory() && depth < 3 && !entry.name.startsWith('.')) await walk(name, depth + 1);
      else if (entry.isFile() && PICTURE.test(entry.name)) files.push(name);
    }
  };
  for (const folder of FOLDERS) await walk(folder, 0);
  const sized = await Promise.all(files.map(async file => {
    const { width = 0, height = 0 } = await sharp(path.join(projectDir, file), { limitInputPixels: 64_000_000 }).metadata().catch(() => ({ width: 0, height: 0 }));
    const long = Math.max(width, height), ratio = long / Math.max(1, Math.min(width, height));
    return long >= 900 && ratio >= 1.4 && ratio <= 2.4 ? [file] : [];
  }));
  return sized.flat();
}
