// What the user hands over with a new game: a design they wrote, pictures, or a folder with both.
// Which files are taken and where they go is shared with the CLI (`design-files.ts` in contracts).
import { GAME_SETUP_LIMITS, admitDesignFiles, designFileKind, type DesignFileKind, type DesignFileRefusal, type RefusedDesignFile } from '@openpixo/contracts';
import type { Dict } from '../../i18n/types';
import type { WizardReference } from './wizard-state';

/** A picked or dropped file. In a folder, `path` starts with the folder's name. */
export interface PickedFile { file: File; path: string }

export const pickedFile = (file: File): PickedFile => ({ file, path: file.webkitRelativePath || file.name });
const describe = ({ file, path }: PickedFile) => ({ path, size: file.size, type: file.type });

export type StoredCounts = Readonly<Record<DesignFileKind, number>>;
const LIMITS: StoredCounts = { document: GAME_SETUP_LIMITS.documents, picture: GAME_SETUP_LIMITS.references };
const NONE: StoredCounts = { document: 0, picture: 0 };

export const referenceKind = (reference: WizardReference): DesignFileKind =>
  designFileKind(reference.file.name, reference.file.type) ?? 'picture';

export type Refused = RefusedDesignFile | { name: string; reason: 'empty-folder' };

let sequence = 0;

/** The held files with the picked ones that fit, and the rest by name. A folder picked again adds only what is new in it. */
export function addPicked(
  held: readonly WizardReference[], picked: readonly PickedFile[], stored: StoredCounts = NONE,
): { references: WizardReference[]; refused: Refused[] } {
  const known = new Set(held.flatMap(item => item.path ?? []));
  const count = (kind: DesignFileKind) => stored[kind] + held.filter(item => referenceKind(item) === kind).length;
  const { accepted, refused } = admitDesignFiles(picked.filter(item => !known.has(item.path)), describe, {
    document: LIMITS.document - count('document'), picture: LIMITS.picture - count('picture'),
  });
  const folders = new Set(picked.flatMap(item => folderOf(item.path) ?? []));
  const used = new Set([...held.map(item => item.path ?? ''), ...accepted.map(item => item.file.path), ...refused.map(item => item.name)].map(folderOf));
  return {
    references: [...held, ...accepted.map(({ file: { file, path }, kind }) => ({
      id: `${Date.now()}-${sequence++}`, file, url: kind === 'picture' ? URL.createObjectURL(file) : '',
      ...(path.includes('/') ? { path } : {}),
    }))],
    refused: [...refused, ...[...folders].filter(name => !used.has(name)).map(name => ({ name, reason: 'empty-folder' as const }))],
  };
}

/** Whether every file attached on Home fits a new game, so its window can take them. */
export const fitsNewGame = (files: readonly File[]): boolean =>
  admitDesignFiles(files.map(pickedFile), describe, LIMITS).refused.length === 0;

function folderOf(path: string): string | null {
  const slash = path.indexOf('/');
  return slash > 0 ? path.slice(0, slash) : null;
}

/** One thing on screen: a picture, a document, or a folder with everything in it. */
export interface AddedItem { key: string; kind: DesignFileKind | 'folder'; name: string; references: WizardReference[] }

export function addedItems(references: readonly WizardReference[]): AddedItem[] {
  const items = new Map<string, AddedItem>();
  for (const reference of references) {
    const folder = reference.path ? folderOf(reference.path) : null;
    const key = folder ? `folder:${folder}` : reference.id;
    const item = items.get(key) ?? { key, kind: folder ? 'folder' : referenceKind(reference), name: folder ?? reference.file.name, references: [] };
    item.references.push(reference);
    items.set(key, item);
  }
  return [...items.values()];
}

/** The names a path in the idea may end in once its file or folder is here. */
export const addedNames = (references: readonly WizardReference[]): string[] =>
  [...new Set(references.flatMap(item => [item.file.name, (item.path && folderOf(item.path)) || '']))].filter(Boolean);

type Translate = (key: keyof Dict, vars?: Record<string, string>) => string;

const NAMES_SHOWN = 5;
const REFUSED_LINES: ReadonlyArray<{ reason: DesignFileRefusal; key: keyof Dict; max?: number }> = [
  { reason: 'document-limit', key: 'game.references.documentLimit', max: LIMITS.document },
  { reason: 'picture-limit', key: 'game.references.overLimit', max: LIMITS.picture },
  { reason: 'too-large', key: 'game.references.tooLarge' },
  { reason: 'empty', key: 'game.references.empty' },
  { reason: 'convert', key: 'game.references.convert' },
  { reason: 'unsupported', key: 'game.references.unsupported' },
];

/** One sentence per reason, naming the files that were not added; empty when none were refused. */
export function describeRefused(t: Translate, locale: string, refused: readonly Refused[]): string[] {
  const separator = locale.toLowerCase().startsWith('zh') ? '、' : ', ';
  // Code, data and logs beside a design are counted: only a file someone picked by itself is worth naming.
  const others = new Map<string, number>();
  for (const { name, reason } of refused) {
    const folder = reason === 'unsupported' ? folderOf(name) : null;
    if (folder) others.set(folder, (others.get(folder) ?? 0) + 1);
  }
  const lines = REFUSED_LINES.flatMap(({ reason, key, max }) => {
    const items = refused.filter(item => item.reason === reason && !(reason === 'unsupported' && folderOf(item.name)));
    if (!items.length) return [];
    const shown = items.slice(0, NAMES_SHOWN).map(item => item.name).join(separator);
    const names = items.length > NAMES_SHOWN
      ? t('game.references.moreNames', { names: shown, count: String(items.length - NAMES_SHOWN) }) : shown;
    return [t(key, { names, ...(max ? { max: String(max) } : {}) })];
  });
  return [...lines,
    ...[...others].map(([name, count]) => t('game.references.folderOthers', { name, count: String(count) })),
    ...refused.filter(item => item.reason === 'empty-folder').map(item => t('game.references.emptyFolder', { name: item.name }))];
}
