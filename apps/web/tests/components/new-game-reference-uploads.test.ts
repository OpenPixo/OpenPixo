import { afterEach, describe, expect, it, vi } from 'vitest';

import { uploadReferences } from '../../src/components/new-game/game-setup-api';
import type { WizardReference } from '../../src/components/new-game/wizard-state';

const reference = (name: string, id = name): WizardReference => ({ id, file: new File(['png'], name, { type: 'image/png' }), url: `blob:${id}` });

/** A fake files route: refuses names already on disk when asked not to overwrite, and records every write. */
function filesRoute(onDisk: string[], failNames: string[] = []) {
  const disk = new Set(onDisk);
  const posts: Array<{ name: string; overwrite: string | null }> = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const form = init?.body as FormData;
    const name = String(form.get('name'));
    const overwrite = form.get('overwrite') as string | null;
    posts.push({ name, overwrite });
    if (failNames.includes(name)) return new Response(JSON.stringify({ error: { message: 'disk full' } }), { status: 500 });
    if (disk.has(name) && overwrite === 'false') return new Response(JSON.stringify({ error: { code: 'FILE_EXISTS' } }), { status: 409 });
    disk.add(name);
    return new Response(JSON.stringify({ file: { name } }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { disk, posts };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('uploadReferences', () => {
  it('numbers new references after the existing ones instead of starting at 01', async () => {
    const { posts } = filesRoute(['art/references/01-image.png']);
    const result = await uploadReferences('p', [reference('image.png')], ['art/references/01-image.png']);
    expect(result.paths).toEqual(['art/references/02-image.png']);
    expect(posts.map(post => post.name)).toEqual(['art/references/02-image.png']);
  });

  it('never overwrites a file already on disk, even one the setup does not list', async () => {
    const { posts } = filesRoute(['art/references/01-image.png', 'art/references/02-image.png']);
    const result = await uploadReferences('p', [reference('image.png')]);
    expect(posts.every(post => post.overwrite === 'false')).toBe(true);
    expect(result.paths).toEqual(['art/references/03-image.png']);
    expect(result.failed).toEqual([]);
  });

  it('gives each picture of one batch its own name', async () => {
    filesRoute([]);
    const result = await uploadReferences('p', [reference('image.png', 'a'), reference('image.png', 'b')], ['art/mood.png']);
    expect(result.paths).toEqual(['art/references/02-image.png', 'art/references/03-image.png']);
  });

  it('reports which pictures failed', async () => {
    filesRoute([], ['art/references/01-broken.png']);
    const broken = reference('broken.png');
    const result = await uploadReferences('p', [broken, reference('fine.png')]);
    expect(result.failed).toEqual([broken]);
    expect(result.paths).toEqual(['art/references/02-fine.png']);
  });
});
