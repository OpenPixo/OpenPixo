import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runAssetCli } from '../../../src/assets/asset-cli.js';
import { encode } from '../../../src/assets/repaint/files.js';
import { planRepaint } from '../../../src/assets/repaint/repaint.js';
import { writeRgb } from '../../../src/game/picture/images.js';
import { edited, knight } from './knight.js';

vi.mock('../../../src/daemon-url.js', () => ({ resolveDaemonUrl: vi.fn(async () => 'http://127.0.0.1:7456') }));

const OWN = knight({ lean: 0 }), ASK = ['repaint', 'art/*.png', '--part', 'the cape', '--as', 'red wool', '--project', 'game'];
let root = '', exit: typeof process.exitCode, asked: Array<{ url: string; body: Record<string, unknown> | null }> = [], model = 'codex-image', out = '', err = '';
beforeEach(async () => {
  exit = process.exitCode; process.exitCode = 0; asked = []; model = 'codex-image'; out = ''; err = '';
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  root = await mkdtemp(path.join(tmpdir(), 'pixo-repaint-cli-'));
  await mkdir(path.join(root, 'art'));
  await writeFile(path.join(root, 'art/knight.png'), await encode(OWN, 'knight.png'));
  vi.spyOn(console, 'log').mockImplementation(line => { out += `${line}\n`; });
  vi.spyOn(process.stdout, 'write').mockImplementation(text => { out += String(text); return true; });
  vi.spyOn(process.stderr, 'write').mockImplementation(text => { err += String(text); return true; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null, answer = (value: unknown) => new Response(JSON.stringify(value));
    asked.push({ url: url.replace('http://127.0.0.1:7456', ''), body });
    if (url.endsWith('/verify/context')) return answer({ projectDir: root, profile: { engine: 'phaser', evidence: [] } });
    if (url.endsWith('/agent-image-models')) return answer({ selected: model, automatic: model });
    if (url.endsWith('/media/generate')) {
      await writeRgb(path.join(root, String(body!.output)), edited(planRepaint([{ name: 'knight.png', image: OWN }], { as: '', redraw: false }), [knight({ lean: 0 }, { cape: 'red' })])[0]!);
      return answer({ taskId: 'one' });
    }
    return answer({ status: 'done' });
  });
});
afterEach(async () => { process.exitCode = exit; vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

it('has the sheet painted through the agent\'s media route and says where to look', async () => {
  vi.stubEnv('PIXO_TOOL_TOKEN', 'token');
  await runAssetCli(ASK);
  expect(process.exitCode).toBe(0);
  const order = asked.find(one => one.url.endsWith('/generate'))!;
  expect(order.url).toBe('/api/tools/media/generate');
  expect(order.body).toMatchObject({ surface: 'image', model: 'codex-image', image: expect.stringMatching(/^art\/repaint\/cape\/tries\/[0-9a-f]{16}-in\.png$/u) });
  expect(out).toContain('Changed 1 of 1 pictures. As they were: art/repaint/cape/before');
  expect(out).toContain('art/repaint/cape/look-1.jpg');
  expect((await readFile(path.join(root, 'art/repaint/cape/before/art/knight.png')))).toEqual(await encode(OWN, 'knight.png'));
});

it('spends no credits for somebody who saw no price', async () => {
  model = 'openpixo-image';
  const { isOpenPixoHostedModel } = await import('../../../src/media/openpixo-hosted-cli.js');
  expect(isOpenPixoHostedModel(model)).toBe(true);
  await runAssetCli(ASK);
  expect(process.exitCode).toBe(1);
  expect(err).toContain('without a price you confirmed');
  expect(asked.some(one => one.url.endsWith('/generate'))).toBe(false);
});

it('counts the paid pictures without asking for any', async () => {
  await runAssetCli([...ASK, '--list', '--json']);
  expect(JSON.parse(out)).toEqual({ name: 'cape', status: 'listed', figures: 1, sheets: { done: 0, total: 1 } });
  expect(asked.map(one => one.url)).toEqual(['/api/projects/game/game/verify/context']);
  await expect(stat(path.join(root, 'art/repaint'))).rejects.toThrow();
});

it('needs to know what becomes what', async () => {
  await runAssetCli(['repaint', 'art/*.png', '--part', 'the cape', '--project', 'game']);
  expect(process.exitCode).toBe(1);
  expect(err).toContain('--as');
  expect(asked).toEqual([]);
});
