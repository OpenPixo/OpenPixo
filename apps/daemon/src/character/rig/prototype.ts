/**
 * Reading the bone-rig prototype's output: `chars/<c>/out/rig-data.js` holds one rig as
 * `(window.RIGS = window.RIGS || []).push({...});` with the atlas inlined as a PNG data URI.
 * Used by tests and the parity harness; never run on user files.
 */

import { readFile } from 'node:fs/promises';
import type { RigData } from './types.js';

export interface PrototypeRig {
  rig: RigData;
  /** The atlas PNG bytes. */
  atlasPng: Buffer;
}

/** Parse the text of a prototype `rig-data.js`. */
export function parsePrototypeRigText(text: string): PrototypeRig {
  const start = text.indexOf('.push(');
  const end = text.lastIndexOf(')');
  if (start < 0 || end <= start) throw new Error('not a prototype rig-data.js: no RIGS.push(...)');
  const raw = JSON.parse(text.slice(start + '.push('.length, end)) as Record<string, unknown> & {
    atlas?: [number, number];
    atlasURI?: string;
  };
  const { atlas, atlasURI, ...rest } = raw;
  if (!Array.isArray(atlas) || atlas.length !== 2) throw new Error('prototype rig has no atlas size');
  if (typeof atlasURI !== 'string') throw new Error('prototype rig has no atlasURI');
  const m = /^data:image\/png;base64,(.*)$/su.exec(atlasURI);
  if (!m) throw new Error('prototype atlasURI is not a base64 PNG data URI');
  const rig = { ...rest, atlasSize: [atlas[0], atlas[1]] } as unknown as RigData;
  rig.anim = rig.anim ?? {};
  rig.finish = rig.finish ?? {};
  rig.chains = rig.chains ?? {};
  return { rig, atlasPng: Buffer.from(m[1]!, 'base64') };
}

/** Read a prototype `out/rig-data.js` file. */
export async function readPrototypeRig(file: string): Promise<PrototypeRig> {
  return parsePrototypeRigText(await readFile(file, 'utf8'));
}
