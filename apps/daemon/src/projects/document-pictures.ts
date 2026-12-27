import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Pictures inside a document the user attached. A design page holds its screens as text in the file,
 * where nobody who plans a game can look at them: the planner asked for a look the page already
 * showed twelve times (弹弓小巫师 run, 2026-12-26). They become files the plan can name.
 */
export interface DocumentPicture { path: string; shows: string }

const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024, MAX_PICTURES = 40;
/** Smaller ones are icons and bullets. */
const LEAST_SIDE = 200;
const LIST = 'pictures.md';
const LIST_LINE = /^- `([^`]+)`(?:: (.*))?$/u;
const DATA = String.raw`data:image/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)`;
const PAGE_IMAGE = /<img\b[^>]*>/giu, NOTE_IMAGE = new RegExp(String.raw`!\[([^\]]{0,500})\]\(\s*${DATA}\)`, 'giu');

const oneLine = (text: string) => text.replace(/&quot;/gu, '"').replace(/&#39;/gu, '\'').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&')
  .replace(/[`\s]+/gu, ' ').trim().slice(0, 160);

function embedded(text: string): Array<{ kind: string; data: string; shows: string }> {
  const pages = [...text.matchAll(PAGE_IMAGE)].flatMap(([tag]) => {
    const source = new RegExp(String.raw`\ssrc\s*=\s*["']?${DATA}`, 'iu').exec(tag);
    return source ? [{ kind: source[1]!, data: source[2]!, shows: oneLine(/\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/iu.exec(tag)?.slice(1).find(Boolean) ?? '') }] : [];
  });
  return [...pages, ...[...text.matchAll(NOTE_IMAGE)].map(match => ({ kind: match[2]!, data: match[3]!, shows: oneLine(match[1]!) }))];
}

/** Opens the list, so a second document of that name is not given these pictures. */
const heading = (document: string) => `Pictures from ${path.posix.basename(document.replaceAll('\\', '/'))}, in its order.`;
/** Where a document's pictures go: `references/<its name>/`, or beside a document that is in there already. */
const folderOf = (document: string) => {
  const { dir, name } = path.posix.parse(document.replaceAll('\\', '/'));
  return `${dir.startsWith('references/') ? dir : 'references'}/${name}`;
};
const isDocument = (document: string) => /\.(?:html?|md)$/iu.test(document);

/** The pictures a document has as files, in its order. Empty when it has none or was attached before this existed. */
export async function documentPictures(projectDir: string, document: string): Promise<DocumentPicture[]> {
  if (!isDocument(document)) return [];
  const folder = folderOf(document);
  const text = await readFile(path.join(projectDir, folder, LIST), 'utf8').catch(() => '');
  if (text.split(/\r?\n/u)[0] !== heading(document)) return [];
  return text.split(/\r?\n/u).flatMap(line => {
    const [, file, shows = ''] = LIST_LINE.exec(line) ?? [];
    return file && !/[\\/]/u.test(file) ? [{ path: `${folder}/${file}`, shows }] : [];
  }).slice(0, MAX_PICTURES);
}

/** Saves them once, beside a list of what each shows. Never overwrites a file: a folder of that name is left as it is. */
export async function saveDocumentPictures(projectDir: string, document: string): Promise<DocumentPicture[]> {
  if (!isDocument(document)) return [];
  const source = path.join(projectDir, document);
  if ((await stat(source)).size > MAX_DOCUMENT_BYTES) return [];
  const found = embedded(await readFile(source, 'utf8'));
  const seen = new Set<string>(), pictures: Array<{ name: string; data: Buffer; shows: string }> = [];
  for (const { kind, data, shows } of found) {
    if (pictures.length >= MAX_PICTURES) break;
    const bytes = Buffer.from(data, 'base64'), hash = createHash('sha256').update(bytes).digest('hex');
    if (seen.has(hash)) continue;
    seen.add(hash);
    const meta = await sharp(bytes, { limitInputPixels: 64_000_000 }).metadata().catch(() => null);
    if (!meta?.width || !meta.height || Math.min(meta.width, meta.height) < LEAST_SIDE) continue;
    pictures.push({ name: `${String(pictures.length + 1).padStart(2, '0')}.${/^jpe?g$/iu.test(kind) ? 'jpg' : kind.toLowerCase()}`, data: bytes, shows });
  }
  if (!pictures.length) return [];
  const folder = folderOf(document), target = path.join(projectDir, folder);
  await mkdir(path.dirname(target), { recursive: true });
  try { await mkdir(target); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return documentPictures(projectDir, document);
    throw error;
  }
  for (const picture of pictures) await writeFile(path.join(target, picture.name), picture.data, { flag: 'wx' });
  await writeFile(path.join(target, LIST), [heading(document), '',
    ...pictures.map(({ name, shows }) => `- \`${name}\`${shows ? `: ${shows}` : ''}`), ''].join('\n'), { flag: 'wx' });
  return documentPictures(projectDir, document);
}
