import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProjectGitBytes } from './git.js';
import type { EditText } from './run-file-writes.js';

/**
 * Taking a run's lines out of a text and leaving the user's. Texts are handled as their bytes, one
 * character each (`latin1`), so no encoding is ever read or written anew.
 */

const inBytes = (text: string): string => Buffer.from(text, 'utf8').toString('latin1');
const lf = (text: string): string => text.replaceAll('\r\n', '\n');

/**
 * What `edits` alone make of `before`, in order, with LF. Null when one of them does not fit: then
 * somebody else had changed the file by that time. Not `sure` when a patch fits in several places and
 * only its line number says where, which the user's own lines would have moved.
 */
export function replayEdits(before: string, edits: readonly EditText[]): { text: string; sure: boolean } | null {
  let text = lf(before);
  let sure = true;
  for (const edit of edits) {
    if ('content' in edit) text = lf(inBytes(edit.content));
    else if ('patch' in edit) {
      const patched = applyPatch(text, lf(inBytes(edit.patch)));
      if (!patched) return null;
      text = patched.text;
      sure &&= patched.sure;
    } else {
      for (const { from, to, all } of edit.replace) {
        const parts = from ? text.split(lf(inBytes(from))) : text ? [] : ['', ''];
        if (parts.length < 2 || (parts.length > 2 && !all)) return null;
        text = parts.join(lf(inBytes(to)));
      }
    }
  }
  return { text, sure };
}

/** A unified diff, by its lines. Its line numbers only choose between places that fit equally well. */
function applyPatch(text: string, patch: string): { text: string; sure: boolean } | null {
  const lines = text.split('\n');
  let [from, moved, sure] = [0, 0, true];
  for (const hunk of patch.split(/^(?=@@)/mu).filter(part => part.startsWith('@@'))) {
    const [header = '', ...body] = hunk.replace(/\n$/u, '').split('\n');
    const said = body.filter(line => !line.startsWith('\\'));
    const old = said.filter(line => !line.startsWith('+')).map(line => line.slice(1));
    const places: number[] = [];
    for (let at = from; at + old.length <= lines.length; at++) if (old.every((line, index) => lines[at + index] === line)) places.push(at);
    const expected = Number(/^@@ -(\d+)/u.exec(header)?.[1]) - (old.length ? 1 : 0) + moved;
    const at = places.length === 1 ? places[0]! : places.find(place => place === expected);
    if (at === undefined) return null;
    if (places.length > 1) sure = false;
    const next = said.filter(line => !line.startsWith('-')).map(line => line.slice(1));
    lines.splice(at, old.length, ...next);
    from = at + next.length;
    moved += next.length - old.length;
  }
  return { text: lines.join('\n'), sure };
}

/** Equal but for line ends, spaces at the end of lines and a byte order mark, which some agents' tools change on their own. */
export function sameLines(a: string, b: string): boolean {
  const bare = (text: string): string => text.replace(/^\xef\xbb\xbf/u, '').replace(/[ \t\r]+$/gmu, '').replace(/\n+$/u, '');
  return bare(a) === bare(b);
}

/** `text`, which has LF, with each line ended as the first of `sources` that has this line ends it. */
export function withEndingsOf(text: string, sources: readonly string[]): string {
  const crlf = new Map<string, boolean>();
  for (const source of sources) {
    for (const line of source.split('\n').slice(0, -1)) {
      const bare = line.endsWith('\r') ? line.slice(0, -1) : line;
      if (!crlf.has(bare)) crlf.set(bare, bare !== line);
    }
  }
  const lines = text.split('\n');
  return lines.map((line, index) => index < lines.length - 1 && crlf.get(line) ? `${line}\r` : line).join('\n');
}

/** What became of `base` in `theirs`, done to `text` as well. Null when both changed the same lines. */
export type MergeTexts = (text: string, base: string, theirs: string) => Promise<string | null>;

/** Runs `work` with a three-way merge by Git, whose files live in a folder of their own meanwhile. */
export async function withMerge<T>(signal: AbortSignal | undefined, work: (merge: MergeTexts) => Promise<T>): Promise<T> {
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'pixo-undo-'));
  let count = 0;
  const merge: MergeTexts = async (text, base, theirs) => {
    if (base === theirs) return text;
    if (base === text) return theirs;
    const names = ['text', 'base', 'theirs'].map(name => path.join(scratch, `${count}-${name}`));
    count += 1;
    await Promise.all([text, base, theirs].map((version, index) => writeFile(names[index]!, version, 'latin1')));
    try { return (await runProjectGitBytes(scratch, ['merge-file', '-p', '-q', ...names], { maxBuffer: 2 * (text.length + base.length + theirs.length) + 1024 ** 2, signal })).toString('latin1'); }
    catch (error) {
      signal?.throwIfAborted();
      // The exit code is the number of conflicts. Anything else that went wrong tells no more than that.
      if (typeof (error as { code?: unknown }).code !== 'number') return null;
      const bare = [text, base, theirs].map(lf);
      if (bare[0] === text && bare[1] === base && bare[2] === theirs) return null;
      // A tool can change the line ends of a whole file, and then no line is as it was.
      const merged = await merge(bare[0]!, bare[1]!, bare[2]!);
      return merged === null ? null : withEndingsOf(merged, [text, theirs]);
    }
  };
  try { return await work(merge); }
  finally { await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {}); }
}
