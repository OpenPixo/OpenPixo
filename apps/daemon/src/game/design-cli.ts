import { openAsBlob } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  FOLLOW_UP_PASS_HEADER,
  GAME_SETUP_LIMITS,
  admitDesignFiles,
  designFileTarget,
  type CreateGameFromTemplateResponse,
  type DesignFile,
  type DesignFileKind,
  type DesignFileRefusal,
  type FollowUpPassAction,
  type GameProjectSetup,
  type NewGameFollowUps,
} from '@openpixo/contracts';

/** `pixo project create-game --design`: the new-game window's files and folder, from a path. */
export const DESIGN_CLI_USAGE = `  --design <file or folder>  A design you already wrote: a document (md, txt, html), a picture, or a folder
                             with both, from anywhere on this computer. It is copied into the game's
                             references/ folder, and planning reads the documents to the end.`;

interface FileOnDisk extends DesignFile { source: string }
interface NotAdded { name: string; reason: DesignFileRefusal | 'failed' }
export interface DesignOnDisk { files: Array<{ file: FileOnDisk; kind: DesignFileKind }>; notAdded: NotAdded[] }

const MAX_FOLDER_FILES = 5000;
const REASONS: Record<NotAdded['reason'], string> = {
  'document-limit': `a game keeps up to ${GAME_SETUP_LIMITS.documents} design documents`,
  'picture-limit': `a game keeps up to ${GAME_SETUP_LIMITS.references} reference images`,
  'too-large': 'larger than 8 MB for a picture or 20 MB for a document',
  empty: 'there is nothing in the file',
  convert: 'save it as .html or .txt first',
  unsupported: 'not a document or a picture',
  failed: 'could not be copied into the game',
};

const NAMES_SHOWN = 5;

/** One line for each reason: a working folder holds far more files than a design. */
export const describeNotAdded = (files: readonly NotAdded[]): string => (Object.keys(REASONS) as Array<NotAdded['reason']>).flatMap(reason => {
  const names = files.filter(file => file.reason === reason).map(file => file.name);
  if (!names.length) return [];
  const more = names.length - NAMES_SHOWN;
  return [`Not added, ${REASONS[reason]}: ${names.slice(0, NAMES_SHOWN).join(', ')}${more > 0 ? ` and ${more} more` : ''}`];
}).join('\n');

async function filesUnder(folder: string, inside: string): Promise<FileOnDisk[]> {
  const files: FileOnDisk[] = [];
  const pending = [{ dir: folder, inside }];
  while (pending.length) {
    const next = pending.pop()!;
    for (const entry of await readdir(next.dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const source = path.join(next.dir, entry.name), name = `${next.inside}/${entry.name}`;
      if (entry.isDirectory()) pending.push({ dir: source, inside: name });
      else if (entry.isFile()) files.push({ source, path: name, size: (await stat(source)).size });
      if (files.length > MAX_FOLDER_FILES) throw new Error(`--design: ${folder} holds more than ${MAX_FOLDER_FILES} files. Point it at the folder of the design itself.`);
    }
  }
  return files;
}

/** Reads what `--design` names before any game is made, so a wrong path leaves nothing behind. */
export async function readDesign(design: string, setup?: GameProjectSetup): Promise<DesignOnDisk> {
  const source = path.resolve(design);
  const info = await stat(source).catch(() => null);
  if (!info) throw new Error(`--design: not found: ${source}`);
  const found = info.isDirectory() ? await filesUnder(source, path.basename(source)) : [{ source, path: path.basename(source), size: info.size }];
  const { accepted, refused } = admitDesignFiles(found, file => file, {
    document: GAME_SETUP_LIMITS.documents - (setup?.documents?.length ?? 0),
    picture: GAME_SETUP_LIMITS.references - (setup?.art?.references?.length ?? 0),
  });
  if (!accepted.length) throw new Error([`--design: there is no design document or picture to add in ${source}`, describeNotAdded(refused)].filter(Boolean).join('\n'));
  return { files: accepted, notAdded: refused };
}

const count = (design: DesignOnDisk, kind: DesignFileKind) => design.files.filter(file => file.kind === kind).length;

/** Declared with the new game, so its one question to the user covers the copies too. */
export const designFollowUps = (design: DesignOnDisk): NewGameFollowUps => ({
  ...(count(design, 'document') ? { documents: count(design, 'document') } : {}),
  ...(count(design, 'picture') ? { references: count(design, 'picture') } : {}),
  setup: true,
});

/** Copies the files into the new game through the ordinary file route, then lists them in its setup. */
export async function putDesignIntoGame(
  design: DesignOnDisk, made: CreateGameFromTemplateResponse, deps: { base: string; requestHeaders: Record<string, string> },
): Promise<{ documents: string[]; references: string[]; notAdded: NotAdded[]; setup: GameProjectSetup | null }> {
  const project = `${deps.base}/api/projects/${encodeURIComponent(made.project.id)}`;
  const passes = [...(made.followUpPasses?.passes ?? [])];
  const headers = (action: FollowUpPassAction): Record<string, string> => {
    const index = passes.findIndex(pass => pass.action === action);
    return { ...deps.requestHeaders, ...(index >= 0 ? { [FOLLOW_UP_PASS_HEADER]: passes.splice(index, 1)[0]!.token } : {}) };
  };
  const written: Record<DesignFileKind, string[]> = { document: [], picture: [] };
  const notAdded: NotAdded[] = [...design.notAdded];
  for (const { file, kind } of design.files) {
    const name = await copyIn(file, project, () => headers('project-write')).catch(() => null);
    if (name) written[kind].push(name);
    else notAdded.push({ name: file.path, reason: 'failed' });
  }
  const added = { documents: written.document, references: written.picture };
  if (!added.documents.length && !added.references.length) return { ...added, notAdded, setup: null };
  const before = made.project.metadata?.gameSetup ?? {};
  const setup: GameProjectSetup = {
    ...before,
    ...(added.documents.length ? { documents: [...before.documents ?? [], ...added.documents] } : {}),
    ...(added.references.length ? { art: { ...before.art, references: [...before.art?.references ?? [], ...added.references] } } : {}),
  };
  const response = await fetch(`${project}/game-setup`, {
    method: 'PUT', headers: { ...headers('game-setup'), 'Content-Type': 'application/json' }, body: JSON.stringify({ setup }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new Error(`The game ${made.project.id} was made and the design copied into it, but its setup could not be saved: ${body?.error?.message ?? response.status}`);
  }
  return { ...added, notAdded, setup };
}

async function copyIn(file: FileOnDisk, project: string, headers: () => Record<string, string>): Promise<string | null> {
  for (let copy = 1; copy <= 20; copy += 1) {
    const name = designFileTarget(file.path, copy);
    const form = new FormData();
    form.append('file', await openAsBlob(file.source), path.basename(file.source));
    form.append('name', name);
    form.append('overwrite', 'false');
    const response = await fetch(`${project}/files`, { method: 'POST', headers: headers(), body: form });
    if (response.status === 409) {
      const code = ((await response.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
      if (code === 'FILE_EXISTS') continue;
      return null;
    }
    if (!response.ok) return null;
    return ((await response.json()) as { file?: { name?: string } }).file?.name ?? name;
  }
  return null;
}
