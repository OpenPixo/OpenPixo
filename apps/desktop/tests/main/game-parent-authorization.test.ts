import { mkdtemp, mkdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir, userInfo } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { defaultGamesRoot, GameParentAuthorization } from '../../src/main/game-parent-authorization.js';
let root: string, documents: string, games: string, authorization: GameParentAuthorization;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-t9-parent-'));
  documents = path.join(root, 'Documents'); await mkdir(documents);
  games = path.join(documents, 'OpenPixo Games'); authorization = new GameParentAuthorization(games);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
it("falls back to the home folder's Documents when Electron cannot resolve Documents", () => {
  expect(defaultGamesRoot(() => documents, root)).toBe(games);
  // What Electron throws on a Windows profile without a Documents folder.
  expect(defaultGamesRoot(() => { throw new Error("Failed to get 'documents' path"); }, root)).toBe(games);
  expect(defaultGamesRoot(() => '', root)).toBe(games);
});
it.runIf(process.platform === 'win32')('uses the Windows account Documents when a temporary profile nests it twice', () => {
  const accountDocuments = path.join(userInfo().homedir, 'Documents');
  const profile = path.join(accountDocuments, 'workspace', 'temporary-home');
  const expected = path.join(accountDocuments, 'OpenPixo Games');
  expect(defaultGamesRoot(() => path.join(profile, 'Documents'), profile)).toBe(expected);
  expect(defaultGamesRoot(() => '', profile)).toBe(expected);
  const redirected = path.join(root, 'OneDrive', 'Documents');
  expect(defaultGamesRoot(() => redirected, profile)).toBe(path.join(redirected, 'OpenPixo Games'));
});
it('authorizes exactly the default games root after explicit creation intent without writing it', async () => {
  await expect(authorization.authorizeCreate({ baseDir: games, createParent: false })).rejects.toThrow();
  // Windows may expose an 8.3 TEMP path. Keep the input as given and expect the canonical result.
  const canonicalGames = path.join(await realpath(documents), 'OpenPixo Games');
  expect(await authorization.authorizeCreate({ baseDir: games, createParent: true })).toBe(canonicalGames);
  await expect(stat(games)).rejects.toMatchObject({ code: 'ENOENT' });
  for (const baseDir of [documents, games + '-other', path.join(root, 'elsewhere'), path.join(games, 'nested', 'games')]) {
    await expect(authorization.authorizeCreate({ baseDir, createParent: true })).rejects.toThrow();
  }
  expect(await authorization.authorizeCreate({ baseDir: path.join(games, 'child'), createParent: true })).toBe(path.join(canonicalGames, 'child'));
});
it('authorizes a direct child of a picked directory, without granting sibling or recursive access', async () => {
  const picked = path.join(root, 'chosen'); await mkdir(picked); await authorization.recordPickedParent(picked);
  expect(await authorization.authorizeCreate({ baseDir: path.join(picked, 'new'), createParent: true })).toBe(path.join(await realpath(picked), 'new'));
  await expect(authorization.authorizeCreate({ baseDir: path.join(picked, 'new', 'nested'), createParent: true })).rejects.toThrow();
  await expect(authorization.authorizeCreate({ baseDir: path.join(root, 'sibling'), createParent: true })).rejects.toThrow();
});
it('keeps a picked folder authorized for a fresh token, and nothing beside it', async () => {
  const picked = path.join(root, 'RageGame'); await mkdir(picked);
  await expect(authorization.authorizeCreate({ baseDir: picked, createParent: true })).rejects.toThrow();
  await authorization.recordPickedParent(picked);
  expect(await authorization.authorizeCreate({ baseDir: picked, createParent: true })).toBe(await realpath(picked));
  await expect(authorization.authorizeCreate({ baseDir: `${picked}-other`, createParent: true })).rejects.toThrow();
});
it('renews a picked folder even when the default Documents path is unusable', async () => {
  const file = path.join(root, 'file');
  await writeFile(file, '');
  const auth = new GameParentAuthorization(path.join(file, 'OpenPixo Games'));
  await auth.recordPickedParent(documents);
  expect(await auth.authorizeCreate({ baseDir: documents, createParent: true })).toBe(await realpath(documents));
  await expect(auth.authorizeCreate({ baseDir: root, createParent: true })).rejects.toThrow();
});
it('refuses junction or symlink escapes from the default and picked parents', async () => {
  const outside = path.join(root, 'outside'); await mkdir(outside);
  await symlink(outside, games, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(authorization.authorizeCreate({ baseDir: games, createParent: true })).rejects.toThrow();
  await expect(authorization.authorizeCreate({ baseDir: path.join(games, 'child'), createParent: true })).rejects.toThrow();
  const picked = path.join(root, 'picked'); await mkdir(picked); await authorization.recordPickedParent(picked);
  const child = path.join(picked, 'redirected'); await symlink(outside, child, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(authorization.authorizeCreate({ baseDir: child, createParent: true })).rejects.toThrow();
});
