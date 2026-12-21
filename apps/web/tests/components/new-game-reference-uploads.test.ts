import { afterEach, describe, expect, it, vi } from 'vitest';
import { USER_APPROVAL_HEADER, USER_APPROVAL_INVALID } from '@openpixo/contracts';

import { uploadReferences } from '../../src/components/new-game/game-setup-api';
import type { WizardReference } from '../../src/components/new-game/wizard-state';
import { withHostApprovals } from '../../src/providers/host-approvals';

/** The desktop main process: one fresh signature for each request it is asked to sign. */
const signer = vi.hoisted(() => ({ signed: [] as Array<{ action: string; projectId: string | null; token: string }> }));
vi.mock('../../src/providers/user-approval', () => ({
  canSignUserApprovals: () => true,
  userApprovalHeaders: async (action: string, projectId: string | null) => {
    const token = `nonce-${signer.signed.length + 1}`;
    signer.signed.push({ action, projectId, token });
    return { 'x-pixo-user-approval': token };
  },
}));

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

afterEach(() => { vi.unstubAllGlobals(); signer.signed = []; });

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

  // A new game made in the desktop app uploads its pictures one request each. A
  // signature is spent on first use (`requireUserApproval`), so all six land only
  // if each upload carries its own.
  it('in the desktop app signs every picture on its own, so all six are written', async () => {
    const disk = new Set<string>();
    const spent = new Set<string>();
    const send = vi.fn(async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get(USER_APPROVAL_HEADER);
      if (!token || spent.has(token)) {
        return new Response(JSON.stringify({ error: { code: USER_APPROVAL_INVALID, message: 'the signature was already used' } }), { status: 403 });
      }
      spent.add(token);
      const name = String((init.body as FormData).get('name'));
      disk.add(name);
      return new Response(JSON.stringify({ file: { name } }), { status: 200 });
    });
    vi.stubGlobal('fetch', withHostApprovals(send as typeof fetch, new URL('openpixo://app/')));
    const pictures = ['cast', 'combat-hud', 'tide_report', 'clash', 'dam_tally', 'lobby'].map(name => reference(`${name}.png`));

    const result = await uploadReferences('game-id', pictures);

    expect(result.failed).toEqual([]);
    expect(result.paths).toEqual([
      'art/references/01-cast.png', 'art/references/02-combat-hud.png', 'art/references/03-tide_report.png',
      'art/references/04-clash.png', 'art/references/05-dam_tally.png', 'art/references/06-lobby.png',
    ]);
    expect([...disk]).toEqual(result.paths);
    expect(signer.signed.map(({ action, projectId }) => `${action} ${projectId}`)).toEqual(Array(6).fill('project-write game-id'));
  });
});
