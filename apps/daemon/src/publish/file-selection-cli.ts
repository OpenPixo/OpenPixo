import { readFile } from 'node:fs/promises';
import type { PublicGameFile } from '@openpixo/contracts';
import { isPublicSelection } from './bundle.js';

export const FILE_REVIEW_USAGE = `For static games, run --review-files to list eligible files as JSON without sharing anything.
  Keep index.html and the assets the game uses, including dynamic assets.
  Pass the edited JSON using --public-files <file>. Only the creator can select files.`;

export async function readPublicSelection(fileName: string, local = false): Promise<PublicGameFile[]> {
  if (process.env.PIXO_TOOL_TOKEN) throw new Error('Ask the creator to review and select the public files.');
  const payload: unknown = JSON.parse((await readFile(fileName, 'utf8')).replace(/^\uFEFF/u, ''));
  if (!payload || typeof payload !== 'object' || !('files' in payload) || !isPublicSelection(payload.files, local)) {
    throw new Error('Invalid public files. Run --review-files and keep the selected records, including index.html.');
  }
  return payload.files.map(({ path, size, sha256 }) => ({ path, size, sha256 }));
}
