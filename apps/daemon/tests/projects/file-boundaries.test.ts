import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildDocumentPreview } from '../../src/document-preview.js';
import { suggestedExportFilename } from '../../src/export-cli-request.js';
import { pathsOverlap } from '../../src/projects/path-policy.js';
import { prepareHyperFramesAudio } from '../../src/media/hyperframes-audio.js';
import { resolveProjectImageRefs } from '../../src/media/index.js';
import { extractPluginZipToFolder, safeUploadRelativePath } from '../../src/plugins/zip.js';
import {
  buildProjectArchive, createBatchArchiveStream, detectEntryFile, ensureProjectSubdir, isSafeId, readProjectFile, sanitizeName, writeProjectFile,
} from '../../src/projects.js';
import { validateStyleReference } from '../../src/styles/reference.js';

let root: string;
let baseDir: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pixo-files-')));
  baseDir = path.join(root, 'game');
  await mkdir(baseDir);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

it('blocks hidden and ignored archive roots as well as batch members', async () => {
  for (const name of ['.private', 'node_modules']) {
    await mkdir(path.join(baseDir, name));
    await writeFile(path.join(baseDir, name, 'sample.txt'), 'example');
    await expect(buildProjectArchive(root, 'game', name, { baseDir })).rejects.toThrow();
    await expect(createBatchArchiveStream(root, 'game', [name + '/sample.txt'], { baseDir })).rejects.toThrow();
  }
  await expect(ensureProjectSubdir(root, 'game', '.private/drafts', { baseDir })).rejects.toThrow();
});

it('rejects a junction pointing at a hidden folder for backups and uploads', async () => {
  await mkdir(path.join(baseDir, '.private'));
  await writeFile(path.join(baseDir, '.private', 'sample.txt'), 'example');
  await symlink(path.join(baseDir, '.private'), path.join(baseDir, 'alias'), 'junction');
  await expect(buildProjectArchive(root, 'game', 'alias', { baseDir })).rejects.toThrow();
  await expect(ensureProjectSubdir(root, 'game', 'alias/uploads', { baseDir })).rejects.toThrow();
  await expect(ensureProjectSubdir(root, 'game', '.private/uploads', { baseDir })).rejects.toThrow();
});

it('never reads, writes, previews or backs up a file shared outside the tree', async () => {
  const original = path.join(root, 'original.html');
  await writeFile(original, 'example');
  await link(original, path.join(baseDir, 'index.html'));
  await writeFile(path.join(baseDir, 'visible.txt'), 'ok');
  await expect(detectEntryFile(baseDir)).resolves.toBeNull();
  await expect(readProjectFile(root, 'game', 'index.html')).rejects.toThrow();
  await expect(writeProjectFile(root, 'game', 'index.html', 'changed')).rejects.toThrow();
  expect(await readFile(original, 'utf8')).toBe('example');
  await expect(createBatchArchiveStream(root, 'game', ['index.html'])).rejects.toThrow();
  const zip = await JSZip.loadAsync((await buildProjectArchive(root, 'game', '')).buffer);
  expect(zip.file('index.html')).toBeNull();
  expect(await zip.file('visible.txt')?.async('string')).toBe('ok');
});

it('restricts media references after resolving junctions', async () => {
  await writeFile(path.join(root, 'ref.png'), 'example');
  await symlink(root, path.join(baseDir, 'alias'), 'junction');
  await expect(resolveProjectImageRefs('alias/ref.png', [], baseDir)).rejects.toThrow(/--image/);
  await expect(validateStyleReference(baseDir, 'alias/ref.png', false)).rejects.toThrow();
});

it('confines media and style references to visible unshared files', async () => {
  await writeFile(path.join(root, 'ref.png'), 'example');
  await mkdir(path.join(baseDir, '.hidden'));
  await writeFile(path.join(baseDir, '.hidden', 'ref.png'), 'example');
  await link(path.join(root, 'ref.png'), path.join(baseDir, 'shared.png'));
  for (const name of ['.hidden/ref.png', 'shared.png']) {
    await expect(resolveProjectImageRefs(name, [], baseDir)).rejects.toThrow(/--image/);
    await expect(validateStyleReference(baseDir, name, false)).rejects.toThrow();
  }
  await writeFile(path.join(baseDir, 'ref.png'), 'ok');
  expect(await resolveProjectImageRefs('./ref.png', ['ref.png'], baseDir)).toHaveLength(1);
});

it('takes a project picture by its full path, as agents often give it', async () => {
  await mkdir(path.join(baseDir, 'refs'));
  await writeFile(path.join(baseDir, 'refs', 'hero.png'), 'ok');
  await writeFile(path.join(root, 'outside.png'), 'example');
  const full = path.join(baseDir, 'refs', 'hero.png');
  for (const name of [full, full.replaceAll('\\', '/'), 'refs/../refs/hero.png']) {
    expect((await resolveProjectImageRefs(name, [], baseDir)).map(ref => ref.abs)).toEqual([full]);
  }
  for (const name of [path.join(root, 'outside.png'), '../outside.png', baseDir]) {
    await expect(resolveProjectImageRefs(name, [], baseDir)).rejects.toThrow('resolves outside the project directory');
  }
});

it('checks both directions of data overlap with native casing and separator boundaries', () => {
  expect(pathsOverlap(root, baseDir)).toBe(true);
  expect(pathsOverlap(baseDir, root)).toBe(true);
  expect(pathsOverlap(baseDir, baseDir + '-2')).toBe(false);
  expect(pathsOverlap(baseDir, baseDir.toUpperCase())).toBe(process.platform === 'win32');
});

it('accepts only a portable, visible suggested filename of the requested type', () => {
  expect(suggestedExportFilename("attachment; filename*=UTF-8''caf%C3%A9.pdf", 'pdf')).toBe('café.pdf');
  for (const name of ['../report.pdf', '..\\report.pdf', '.private.pdf', 'D:report.pdf', 'report.pdf:stream.pdf', 'NUL.pdf', 'report.exe', 'bad.pdf.']) {
    expect(suggestedExportFilename("attachment; filename*=UTF-8''" + encodeURIComponent(name), 'pdf')).toBe('artifact.pdf');
  }
});

it('rejects normalized traversal and unsafe Windows names in plugin archives', async () => {
  for (const name of ['a:part', 'dir/AUX.txt', 'dir/item.']) expect(() => safeUploadRelativePath(name)).toThrow();
  const zip = new JSZip().file('../sample.txt', 'example');
  await expect(extractPluginZipToFolder(await zip.generateAsync({ type: 'nodebuffer' }), baseDir, 4096)).rejects.toThrow();
});

it('limits decompressed bytes before materializing a plugin file', async () => {
  const zip = new JSZip().file('sample.txt', 'x'.repeat(100_000));
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const loaded = await JSZip.loadAsync(buffer);
  const materialize = vi.spyOn(loaded.file('sample.txt')!, 'async');
  vi.spyOn(JSZip, 'loadAsync').mockResolvedValueOnce(loaded);
  await expect(extractPluginZipToFolder(buffer, baseDir, 4096)).rejects.toThrow(/size/);
  expect(materialize).not.toHaveBeenCalled();
});

it('bounds actual XML bytes even without size hints and propagates failures for optional sheets', async () => {
  const zip = new JSZip().file('xl/worksheets/sheet1.xml', 'x'.repeat(5 * 1024 * 1024 + 1));
  vi.spyOn(JSZip, 'loadAsync').mockResolvedValueOnce(zip);
  await expect(buildDocumentPreview({ name: 'table.xlsx', buffer: Buffer.alloc(0) })).rejects.toMatchObject({ statusCode: 413 });
});

it('limits the combined output of multiple compressed plugin files', async () => {
  const zip = new JSZip().file('one.txt', 'x'.repeat(2100)).file('two.txt', 'x'.repeat(2100));
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await expect(extractPluginZipToFolder(buffer, baseDir, 4096)).rejects.toThrow(/size/);
  await expect(readFile(path.join(baseDir, 'two.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('uses portable project names without trailing-dot or device aliases', () => {
  for (const name of ['NUL', 'Lpt1.txt', 'Demo.']) {
    expect(isSafeId(name)).toBe(false);
    expect(sanitizeName(name)).not.toBe(name);
  }
  expect(isSafeId('game.v2')).toBe(true);
  expect(sanitizeName('hero.v2.png')).toBe('hero.v2.png');
});

it('excludes shared files from audio tracks as well as image inputs', async () => {
  const original = path.join(root, 'sample.wav');
  await writeFile(original, 'example');
  await link(original, path.join(baseDir, 'sample.wav'));
  await expect(prepareHyperFramesAudio('<audio src="sample.wav" data-duration="1"></audio>', baseDir)).rejects.toThrow();
});
