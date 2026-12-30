// Files a user hands over with a new game: a design they already wrote, pictures of what they
// mean, or a folder with both. The new-game window and `pixo project create-game --design` take
// the same files, refuse the same ones and put them in the same places. Pure: names and sizes only.

export type DesignFileKind = 'document' | 'picture';

const DOCUMENT = /\.(?:md|markdown|txt|html?)$/iu;
const PICTURE = /\.(?:png|jpe?g|webp|gif|bmp|avif|svg)$/iu;
/** Written designs the planner cannot open. Saved as a web page or text, they can be. */
const CONVERTIBLE = /\.(?:docx?|pdf|odt|rtf|pages|pptx?|key|xlsx?|numbers)$/iu;
/** What a folder carries that no one means to hand over. Left out without a word. */
const IGNORED = /^(?:\..*|node_modules|__MACOSX|Thumbs\.db|desktop\.ini)$/iu;

/** `POST /api/projects/:id/files` takes less than 20 MB. */
export const DESIGN_FILE_MAX_BYTES: Readonly<Record<DesignFileKind, number>> = { document: 20 * 1024 * 1024 - 1, picture: 8 * 1024 * 1024 };

/** What a file picker should offer first. */
export const DESIGN_FILE_ACCEPT = '.md,.markdown,.txt,.html,.htm,image/*';

export interface DesignFile {
  /** Its name, or its path from the folder it came in: `mahjong/img/1.png`. */
  path: string;
  size: number;
  /** The media type, where the source knows it. */
  type?: string;
}

export type DesignFileRefusal = 'document-limit' | 'picture-limit' | 'too-large' | 'empty' | 'convert' | 'unsupported';
export interface RefusedDesignFile { name: string; reason: DesignFileRefusal }

export function designFileKind(name: string, type = ''): DesignFileKind | null {
  if (DOCUMENT.test(name)) return 'document';
  return PICTURE.test(name) || type.startsWith('image/') ? 'picture' : null;
}

const depth = (path: string) => path.split('/').length;
const forwardSlashes = (path: string) => path.replace(/\\/gu, '/');
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * Which files fit into the free places, and every other one with its reason, so the user can be
 * told by name. Files picked one by one keep their order. A folder's files come from the top down:
 * the design lies there, and older versions and drafts lie deeper.
 */
export function admitDesignFiles<T>(
  files: readonly T[], describe: (file: T) => DesignFile, room: Readonly<Record<DesignFileKind, number>>,
): { accepted: Array<{ file: T; kind: DesignFileKind }>; refused: RefusedDesignFile[] } {
  const all = files.map(file => { const { path, size, type } = describe(file); return { file, path: forwardSlashes(path), size, type }; });
  const single = all.filter(item => !item.path.includes('/'));
  const inFolder = all.filter(item => item.path.includes('/') && !item.path.split('/').some(part => IGNORED.test(part)))
    .sort((a, b) => depth(a.path) - depth(b.path) || byName.compare(a.path, b.path));
  const accepted: Array<{ file: T; kind: DesignFileKind }> = [];
  const refused: RefusedDesignFile[] = [];
  const left = { ...room };
  for (const { file, path, size, type } of [...single, ...inFolder]) {
    const kind = designFileKind(path, type);
    if (!kind) refused.push({ name: path, reason: CONVERTIBLE.test(path) ? 'convert' : 'unsupported' });
    else if (size <= 0) refused.push({ name: path, reason: 'empty' });
    else if (size > DESIGN_FILE_MAX_BYTES[kind]) refused.push({ name: path, reason: 'too-large' });
    else if (left[kind] <= 0) refused.push({ name: path, reason: `${kind}-limit` });
    else { left[kind] -= 1; accepted.push({ file, kind }); }
  }
  return { accepted, refused };
}

const TARGET_MAX_CHARS = 220, SEGMENT_MAX_CHARS = 80;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu;

/** One file or folder name every system can hold; empty for a segment that only moves around. */
function portableSegment(segment: string): string {
  const cleaned = segment.replace(/[<>:"|?*\u0000-\u001f]/gu, '_').trim().replace(/^\.+/u, '').replace(/[. ]+$/u, '');
  if (!cleaned) return '';
  const dot = cleaned.lastIndexOf('.');
  const ending = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  const short = cleaned.length > SEGMENT_MAX_CHARS ? `${cleaned.slice(0, SEGMENT_MAX_CHARS - ending.length)}${ending}` : cleaned;
  return WINDOWS_DEVICE.test(short) ? `_${short}` : short;
}

/**
 * Where a handed-over file goes in the game: under `references/`, with the folder it came in kept
 * whole so a page still finds its pictures. `copy` is 2 or more when the name before was taken.
 */
export function designFileTarget(path: string, copy = 1): string {
  const parts = forwardSlashes(path).split('/').map(portableSegment).filter(Boolean);
  const name = parts.pop() ?? 'design.txt';
  const dot = name.lastIndexOf('.');
  const numbered = copy < 2 ? name : dot > 0 ? `${name.slice(0, dot)}-${copy}${name.slice(dot)}` : `${name}-${copy}`;
  while (parts.length && ['references', ...parts, numbered].join('/').length > TARGET_MAX_CHARS) parts.pop();
  return ['references', ...parts, numbered].join('/');
}

const PATH_START = String.raw`(?:file:\/\/|[A-Za-z]:[\\/]|\\\\[^\\\s]+\\|~[\\/]|\/(?:Users|home|Volumes|mnt|media)\/)`;
const NOT_INSIDE_A_WORD = String.raw`(?<![\w/.:~\\-])`;
const OUTSIDE_PATH = new RegExp(
  String.raw`(?<=["'“‘「『])${PATH_START}[^"'”’」』\r\n]*|${NOT_INSIDE_A_WORD}${PATH_START}[^\s"'“”‘’「」『』《》<>|?*，。；：！？、（）]*`, 'gu');

/**
 * Paths on this computer written into an idea. The agent works inside the game's folder and cannot
 * open them. One whose file or folder is among `added` needs no word any more.
 */
export function outsidePathsIn(text: string, added: readonly string[] = []): string[] {
  const names = added.map(name => name.trim().toLowerCase()).filter(Boolean);
  return [...text.matchAll(OUTSIDE_PATH)].flatMap(match => {
    const line = text.slice(match.index).split(/\r?\n/u, 1)[0]!.toLowerCase();
    if (names.some(name => line.includes(name))) return [];
    const path = match[0].replace(/[\s.,;:!?)]+$/u, '');
    return path ? [path] : [];
  });
}
