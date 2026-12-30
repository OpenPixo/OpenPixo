import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { runAssetCli } from '../../src/assets/asset-cli.js';

let dir: string; const cwd = process.cwd(), out: string[] = [];
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'plate-')); process.chdir(dir); out.length = 0; vi.spyOn(console, 'log').mockImplementation(line => { out.push(String(line)); }); });
afterEach(async () => { process.chdir(cwd); vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });

it('says where words may lie on a painted button', async () => {
  const border = { r: 230, g: 170, b: 40, alpha: 1 }, middle = await sharp({ create: { width: 160, height: 40, channels: 4, background: { r: 60, g: 35, b: 20, alpha: 1 } } }).png().toBuffer();
  await sharp({ create: { width: 200, height: 80, channels: 4, background: border } }).composite([{ input: middle, left: 20, top: 20 }]).png().toFile('button.png');
  await sharp({ create: { width: 200, height: 80, channels: 4, background: { ...border, alpha: 0 } } }).png().toFile('empty.png');
  await runAssetCli(['plate', '*.png']);
  expect(out).toHaveLength(2);
  const room = /button\.png \(200x80\): room left (\d+), top (\d+), right (\d+), bottom (\d+); corners/u.exec(out[0]!)!.slice(1).map(Number);
  for (const side of room) { expect(side).toBeGreaterThanOrEqual(20); expect(side).toBeLessThanOrEqual(24); }
  expect(out[1]).toContain('no free middle');
});

/** One way to measure, in three places: the Phaser starter has the same code, and Godot's starter is checked with a real engine. */
it('is what the Phaser starter measures with', async () => {
  const repo = path.resolve(import.meta.dirname, '../../../..'), code = async (file: string): Promise<string> => { const text = (await readFile(path.join(repo, file), 'utf8')).replaceAll('\r\n', '\n'); return text.slice(text.indexOf('/** Pixels from the left')).trim(); };
  expect(await code('game-templates/phaser3-vite/files/src/painted-plate.ts')).toBe(await code('packages/contracts/src/api/painted-plate.ts'));
  const [first, ...others] = await Promise.all(['godot4-2d', 'godot4-3d', 'godot4-story'].map(name => readFile(path.join(repo, `game-templates/${name}/files/ui/painted_frame.gd`), 'utf8')));
  for (const other of others) expect(other).toBe(first);
});
