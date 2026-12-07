/**
 * The pose runtime is what game players and the browser viewer run, so it must not reach image code, Node
 * built-ins or build-time packages. Follows every relative import from `pose/` and checks what it reaches.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const RIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/character/rig');
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]/gmu;

function reach(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const walk = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      if (!spec!.startsWith('.')) packages.add(spec!);
      else walk(path.resolve(path.dirname(file), spec!.replace(/\.js$/u, '.ts')));
    }
  };
  walk(entry);
  return { files: [...files].map((f) => path.relative(RIG, f).replaceAll('\\', '/')), packages: [...packages] };
}

describe('pose runtime stays browser-safe', () => {
  it('imports no packages and no build-time modules', () => {
    const { files, packages } = reach(path.join(RIG, 'pose', 'index.ts'));
    expect(packages).toEqual([]);
    expect(files.filter((f) => !f.startsWith('pose/') && f !== 'types.ts' && f !== 'template.ts')).toEqual([]);
  });
});
