import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { measureFrame, readRgba, summarizeFrames } from '../../src/assets/ops/frames.js';
import { imageGenerationNote } from '../../src/media/image-sheet.js';
import { generateMedia } from '../../src/media/index.js';
import { imageSheetCliRequestOptions } from '../../src/media/image-size-cli.js';
import { resolveSheetRequest, withSheetMatch } from '../../src/media/sheet-request.js';

// One render cut into pieces: a mocked OpenAI-compatible endpoint stands in for any
// image provider, so nothing reaches the network and nothing is spent.

const MAGENTA = { r: 255, g: 0, b: 255 };

/** A 1536x1024 render on a flat magenta backdrop, one coloured block per listed 512 px cell. */
async function sheetRender(blocks: Array<{ cell: number; left: number; top: number; width: number; height: number } | null>): Promise<string> {
  const composites = [];
  for (const block of blocks) {
    if (!block) continue;
    const column = (block.cell - 1) % 3, row = Math.floor((block.cell - 1) / 3);
    composites.push({
      input: await sharp({ create: { width: block.width, height: block.height, channels: 3, background: { r: 30, g: 160, b: 60 } } }).png().toBuffer(),
      left: column * 512 + block.left, top: row * 512 + block.top,
    });
  }
  const render = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: MAGENTA } }).composite(composites).png().toBuffer();
  return render.toString('base64');
}

describe('generate --sheet', () => {
  let root: string;
  let projectRoot: string;
  let projectsRoot: string;
  const saved = { config: process.env.PIXO_MEDIA_CONFIG_DIR, data: process.env.PIXO_DATA_DIR, key: process.env.PIXO_CUSTOM_IMAGE_API_KEY };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'pixo-image-sheet-'));
    projectRoot = path.join(root, 'project-root');
    projectsRoot = path.join(projectRoot, '.pixo', 'projects');
    await mkdir(projectsRoot, { recursive: true });
    delete process.env.PIXO_MEDIA_CONFIG_DIR;
    delete process.env.PIXO_DATA_DIR;
    delete process.env.PIXO_CUSTOM_IMAGE_API_KEY;
    await writeFile(path.join(projectRoot, '.pixo', 'media-config.json'),
      JSON.stringify({ providers: { 'custom-image': { baseUrl: 'https://images.example.test/v1', model: 'acme-image' } } }));
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    for (const [key, value] of [['PIXO_MEDIA_CONFIG_DIR', saved.config], ['PIXO_DATA_DIR', saved.data], ['PIXO_CUSTOM_IMAGE_API_KEY', saved.key]] as const) {
      if (value == null) delete process.env[key]; else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });

  function stubProvider(b64: string) {
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ data: [{ b64_json: b64 }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    return requests;
  }

  it('renders once with the layout in the prompt and writes each icon under its name at its size', async () => {
    const requests = stubProvider(await sheetRender([
      { cell: 1, left: 156, top: 156, width: 200, height: 200 },
      { cell: 2, left: 100, top: 200, width: 300, height: 100 },
      { cell: 3, left: 312, top: 156, width: 200, height: 200 },
      null,
    ]));
    const resolved = resolveSheetRequest({ surface: 'image', model: 'custom-image', prompt: 'Farm pickups', output: 'assets/icons/pickups-sheet.png',
      width: 64, height: 64, background: 'transparent', sheet: { columns: 3, rows: 2, names: ['coin', 'heart', 'key', 'gem'] } }, 'openai');
    if (!resolved.ok) throw new Error(resolved.message);
    expect(resolved.body).not.toHaveProperty('width');
    expect(resolved.body.aspect).toBe('4:3');

    const result = await generateMedia({
      projectRoot, projectsRoot, projectId: 'game', surface: 'image', model: 'custom-image',
      prompt: resolved.body.prompt as string, output: 'assets/icons/pickups-sheet.png', aspect: resolved.body.aspect as string,
      background: 'transparent', sheet: resolved.plan,
    });

    expect(requests).toHaveLength(1);
    const sent = String(requests[0]!.prompt);
    expect(sent).toMatch(/^Farm pickups\n\nLayout: one image split into an even grid of 3 columns and 2 rows/);
    expect(sent).toContain('Cells in order: 1 coin, 2 heart, 3 key, 4 gem; the remaining 2 cells empty.');
    // The sheet is not sized, so it is not cropped to the drawing.
    expect(sent).not.toContain('Final asset size');
    expect(result).toMatchObject({ name: 'assets/icons/pickups-sheet.png', width: 1536, height: 1024, renderedWidth: 1536, renderedHeight: 1024,
      sheet: { columns: 3, rows: 2, frames: false, cellWidth: 512, cellHeight: 512 } });
    expect(result.pieces).toEqual([
      { cell: 1, name: 'assets/icons/coin.png', width: 64, height: 64, drawn: { left: 0, top: 0, width: 64, height: 64 } },
      { cell: 2, name: 'assets/icons/heart.png', width: 64, height: 64, drawn: expect.objectContaining({ left: 0, width: 64 }) },
      { cell: 3, name: 'assets/icons/key.png', width: 64, height: 64, touchesEdge: true, drawn: expect.any(Object) },
      { cell: 4, name: 'assets/icons/gem.png', width: 64, height: 64, empty: true },
    ]);
    expect(result.warnings).toEqual(expect.arrayContaining([
      'cell 3 (key) runs into the drawing next to it or off the sheet, so part of it is missing or not its own',
      'cell 4 (gem) came out empty',
    ]));
    expect(result.note).toBe('rendered 1536x1024 as one sheet, cut into 4 pieces of 64x64.');
    const coin = await readRgba(await readFile(path.join(projectsRoot, 'game/assets/icons/coin.png')));
    // The block fills the icon: fitted on its own, as one generated image would be.
    expect(measureFrame(coin).bounds).toEqual({ left: 0, top: 0, width: 64, height: 64 });
    const heart = measureFrame(await readRgba(await readFile(path.join(projectsRoot, 'game/assets/icons/heart.png'))));
    expect(heart.bounds).toMatchObject({ width: 64, left: 0 });
    expect(heart.bounds!.height).toBeLessThan(24);
    await expect(stat(path.join(projectsRoot, 'game/assets/icons/pickups-sheet.png'))).resolves.toBeTruthy();
  });

  it('cuts animation frames onto one canvas, one scale, feet on one line', async () => {
    stubProvider(await sheetRender([
      { cell: 1, left: 200, top: 100, width: 100, height: 300 },
      { cell: 2, left: 300, top: 60, width: 100, height: 300 },
      { cell: 4, left: 180, top: 140, width: 100, height: 300 },
      { cell: 5, left: 260, top: 100, width: 100, height: 300 },
    ]));
    const resolved = resolveSheetRequest({ surface: 'image', model: 'custom-image', prompt: 'Hero running, side view', output: 'assets/hero/hero-run-sheet.png',
      width: 48, height: 96, sheet: { columns: 2, rows: 2, frames: true } }, 'openai');
    if (!resolved.ok) throw new Error(resolved.message);
    expect(resolved.body.background).toBe('transparent');
    expect(resolved.plan.names).toEqual(['hero-run-1', 'hero-run-2', 'hero-run-3', 'hero-run-4']);
    // Frame cells come from a 3x2 render here on purpose: the cut follows the grid asked for.
    const result = await generateMedia({
      projectRoot, projectsRoot, projectId: 'game', surface: 'image', model: 'custom-image',
      prompt: resolved.body.prompt as string, output: 'assets/hero/hero-run-sheet.png', background: 'transparent', sheet: resolved.plan,
    });
    expect(result.pieces?.map((piece) => piece.name)).toEqual(['assets/hero/hero-run-1.png', 'assets/hero/hero-run-2.png', 'assets/hero/hero-run-3.png', 'assets/hero/hero-run-4.png']);
    const frames = await Promise.all(result.pieces!.map(async (piece) => measureFrame(await readRgba(await readFile(path.join(projectsRoot, 'game', piece.name))))));
    expect(frames.every((frame) => frame.width === 48 && frame.height === 96)).toBe(true);
    expect(summarizeFrames(frames)).toMatchObject({ baselineSpreadPx: 0, sameCanvas: true });
    expect(result.note).toMatch(/cut into 4 frames of 48x96\. Measured: every frame is there, whole and steady\. Another sheet of this character comes out at another size unless it is made with --match/);
  });

  it('draws the next sheet of a character at the size of its finished frames', async () => {
    const game = path.join(projectsRoot, 'game');
    await mkdir(path.join(game, 'assets/hero'), { recursive: true });
    // 100x300 in the sheet, 20x60 in the game.
    for (const name of ['idle-1', 'idle-2']) {
      const body = await sharp({ create: { width: 20, height: 60, channels: 4, background: '#1ea03c' } }).png().toBuffer();
      await writeFile(path.join(game, `assets/hero/${name}.png`), await sharp({ create: { width: 48, height: 96, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: body, left: 14, top: 36 }]).png().toBuffer());
    }
    const cells = [[1, 200], [2, 300], [4, 200], [5, 300]].map(([cell, left]) => ({ cell: cell!, left: left!, top: 100, width: 100, height: 300 }));
    const make = async (size: { width: number; height: number }) => {
      stubProvider(await sheetRender(cells));
      const sheet = { columns: 2, rows: 2, frames: true, match: ['assets/hero/idle-1.png', 'assets/hero/idle-2.png'] };
      const resolved = resolveSheetRequest({ surface: 'image', model: 'custom-image', prompt: 'Hero swinging an axe', output: 'assets/hero/swing-sheet.png', ...size, sheet }, 'openai');
      if (!resolved.ok) throw new Error(resolved.message);
      const matched = await withSheetMatch(resolved.plan, sheet, game);
      if (!matched.ok) throw new Error(matched.message);
      return generateMedia({ projectRoot, projectsRoot, projectId: 'game', surface: 'image', model: 'custom-image',
        prompt: resolved.body.prompt as string, output: 'assets/hero/swing-sheet.png', background: 'transparent', sheet: matched.plan });
    };
    const result = await make({ width: 48, height: 96 });
    const swing = measureFrame(await readRgba(await readFile(path.join(game, 'assets/hero/swing-1.png'))));
    expect(swing).toMatchObject({ width: 48, height: 96, bounds: { width: 20, height: 60 }, bottomGap: 0 });
    expect(result.note).toMatch(/4 frames of 48x96\. Measured: [^.]+\. The character is as large as in the 2 matched frames\.$/);
    // Too small a frame grows; the hero does not shrink into it.
    const grown = await make({ width: 48, height: 48 });
    expect(grown.pieces![0]).toMatchObject({ width: 48, height: 61 });
    expect(grown.note).toMatch(/These frames are larger than asked/);
  });

  // 堕天, 2026-12-29: 403 uncut sheets shipped beside the 4,637 frames cut from them. The export was 813 MB instead of 246.
  it('leaves the uncut sheet out of a Godot game, and says so', async () => {
    const game = path.join(projectsRoot, 'game'), marker = path.join(game, 'art/hero/run-sheet.png.import');
    const make = async (output = 'art/hero/run-sheet.png') => {
      stubProvider(await sheetRender([1, 2, 4, 5].map(cell => ({ cell, left: 200, top: 100, width: 100, height: 300 }))));
      const resolved = resolveSheetRequest({ surface: 'image', model: 'custom-image', prompt: 'Hero running', output, width: 48, height: 96, sheet: { columns: 2, rows: 2, frames: true } }, 'openai');
      if (!resolved.ok) throw new Error(resolved.message);
      return generateMedia({ projectRoot, projectsRoot, projectId: 'game', surface: 'image', model: 'custom-image',
        prompt: resolved.body.prompt as string, output, background: 'transparent', sheet: resolved.plan });
    };
    await mkdir(game, { recursive: true });
    const settings = (version: string) => writeFile(path.join(game, 'project.godot'), `config_version=5\n[application]\nconfig/features=PackedStringArray("${version}")\n`);
    // Older editors do not know the marker and would report an error instead.
    await settings('4.2');
    expect((await make()).sheet).not.toHaveProperty('leftOut');
    await expect(stat(marker)).rejects.toThrow();

    await settings('4.7');
    const left = await make();
    expect(await readFile(marker, 'utf8')).toBe('[remap]\n\nimporter="skip"\n');
    expect(left.sheet).toMatchObject({ leftOut: true });
    expect(left.note).toMatch(/Godot leaves the uncut art\/hero\/run-sheet\.png out of the game/);
    // Someone who shows the sheet itself has told Godot so.
    await writeFile(marker, '[remap]\n\nimporter="texture"\n');
    expect((await make()).sheet).not.toHaveProperty('leftOut');
    expect(await readFile(marker, 'utf8')).toContain('importer="texture"');
    // Nobody else reads such a file. What a web game serves ships whole, so there it is said.
    await rm(path.join(game, 'project.godot'));
    const web = await make('public/assets/hero/run-sheet.png');
    await expect(stat(path.join(game, 'public/assets/hero/run-sheet.png.import'))).rejects.toThrow();
    expect(web.note).toMatch(/public\/assets\/hero\/run-sheet\.png ships with the game .*outside public\//);
  });

  // Test round of 2026-12-29: after its pictures were painted the art worker checked, measured and joined them in
  // separate steps, and each step waited for its agent.
  it('measures the frames as it cuts them and joins them for the engine in the same call', async () => {
    const game = path.join(projectsRoot, 'game');
    const make = async (blocks: Parameters<typeof sheetRender>[0], sheet: Record<string, unknown> = {}) => {
      stubProvider(await sheetRender(blocks));
      const resolved = resolveSheetRequest({ surface: 'image', model: 'custom-image', prompt: 'Hero', output: 'public/assets/hero/hero-sheet.png', width: 48, height: 96,
        sheet: { columns: 2, rows: 2, frames: true, ...sheet } }, 'openai');
      if (!resolved.ok) throw new Error(resolved.message);
      return generateMedia({ projectRoot, projectsRoot, projectId: 'game', surface: 'image', model: 'custom-image',
        prompt: resolved.body.prompt as string, output: 'public/assets/hero/hero-sheet.png', background: 'transparent', sheet: resolved.plan });
    };
    await mkdir(game, { recursive: true });
    await writeFile(path.join(game, 'package.json'), JSON.stringify({ dependencies: { phaser: '3.90.0' } }));
    const even = [1, 2, 4, 5].map((cell) => ({ cell, left: 200, top: 100, width: 100, height: 300 }));
    const eight = [0, 1].flatMap((row) => [0, 1, 2, 3].map((column) => ({ cell: 1, left: column * 384 + 142, top: row * 512 + 100, width: 100, height: 300 })));
    const good = await make(eight, { columns: 4, clips: ['idle', 'run'], fps: 12, loop: false });
    const base = 'public/assets/hero/hero-clips';
    expect(good.sheet).toMatchObject({ steady: true, clips: { names: ['idle', 'run'], framesEach: 4, fps: 12, loop: false,
      files: [`${base}.png`, `${base}.phaser.json`, `${base}.animations.json`, `${base}.sheet.json`] } });
    expect(await sharp(path.join(game, `${base}.png`)).metadata()).toMatchObject({ width: 192, height: 192 });
    expect(JSON.parse(await readFile(path.join(game, `${base}.sheet.json`), 'utf8'))).toMatchObject({ animations: ['idle', 'run'], columns: 4, fps: 12, loop: false, cell: { width: 48, height: 96 } });
    expect(good.note).toContain(`Joined for the engine as ${base}.png, ${base}.phaser.json`);
    expect(good.note).toContain('clips idle, run of 4 frames at 12 a second, played once.');
    expect(good.warnings ?? []).toEqual([]);

    // One frame drawn at half the height: said in words, and made again it replaces the files it left before.
    const bad = await make([...even.slice(0, 3), { cell: 5, left: 200, top: 250, width: 100, height: 150 }], { clips: ['run'] });
    expect(bad.sheet).toMatchObject({ steady: false, clips: { names: ['run'], framesEach: 4, fps: 8, loop: true } });
    expect(bad.warnings).toEqual([expect.stringMatching(/height changes by \d+(?:\.\d+)?% \(frame 4 shortest/)]);
    expect(bad.note).not.toContain('Measured');
    expect(await sharp(path.join(game, `${base}.png`)).metadata()).toMatchObject({ width: 192, height: 96 });
    expect((await readdir(path.join(game, 'public/assets/hero'))).filter((name) => name.includes('.tmp'))).toEqual([]);
    // Without the flag nothing is joined.
    expect((await make(even)).sheet).not.toHaveProperty('clips');
  });

  it('takes the clips from the command line and refuses what cannot be joined', () => {
    expect(imageSheetCliRequestOptions({ sheet: '4x2', frames: true, clips: 'idle, run', fps: '12', 'no-loop': true })).toEqual({ sheet: { columns: 4, rows: 2, frames: true, clips: ['idle', 'run'], fps: 12, loop: false } });
    expect(() => imageSheetCliRequestOptions({ sheet: '4x2', clips: 'run' })).toThrow('clips goes with frames');
    expect(() => imageSheetCliRequestOptions({ sheet: '4x2', frames: true, clips: 'a,b,c' })).toThrow('8 frames cannot be split evenly into 3 clips');
    expect(() => imageSheetCliRequestOptions({ sheet: '4x2', frames: true, clips: 'run', fps: 'fast' })).toThrow('fps');
    expect(() => imageSheetCliRequestOptions({ sheet: '4x2', frames: true, fps: '8' })).toThrow('go with clips');
    expect(() => imageSheetCliRequestOptions({ clips: 'run' })).toThrow('--sheet');
  });

  it('gives every movement on a shared sheet enough pictures, and tells the model which cells are which', () => {
    const base = { surface: 'image', model: 'custom-image', prompt: 'The bell ringer', output: 'art/gom-sheet.png' };
    const sheet = (columns: number, rows: number, clips: string[], extra: Record<string, unknown> = {}) => resolveSheetRequest({ ...base, sheet: { columns, rows, frames: true, clips, ...extra } }, 'openai');
    // r1 and r2 of the boss duel: idle, walk and jump on six cells, two pictures each.
    expect(sheet(3, 2, ['idle', 'walk', 'jump'])).toMatchObject({ ok: false, message: expect.stringMatching(/^2 pictures each is too few for 3 movements.*--sheet 4x4/) });
    expect(sheet(2, 1, ['blink'])).toMatchObject({ ok: true });
    expect(sheet(4, 4, ['west', 'north-west', 'north', 'south'])).toMatchObject({ ok: true });
    const blows = sheet(4, 4, ['sweep', 'floor_slam'], { loop: false });
    if (!blows.ok) throw new Error(blows.message);
    expect(blows.body.prompt).toContain('The cells show 2 movements of the same character: cells 1 to 8 sweep, cells 9 to 16 floor slam. Within a movement each cell is the moment right after the cell before it');
    expect(blows.body.prompt).not.toContain('leads back into its first');
    const walk = sheet(4, 2, ['walk']);
    if (!walk.ok) throw new Error(walk.message);
    expect(walk.body.prompt).toContain('one movement of the same character: cells 1 to 8 walk');
    expect(walk.body.prompt).toContain('whose last moment leads back into its first: the same design');
  });

  it('names a frame it cannot match before anything is generated', async () => {
    const sheet = { columns: 2, rows: 1, frames: true, match: ['assets/hero/none.png'] };
    const resolved = resolveSheetRequest({ surface: 'image', model: 'custom-image', prompt: 'Hero', output: 'hero-sheet.png', sheet }, 'openai');
    if (!resolved.ok) throw new Error(resolved.message);
    expect(await withSheetMatch(resolved.plan, sheet, projectsRoot)).toEqual({ ok: false, message: 'match: "assets/hero/none.png" is not a readable image in the project' });
    expect(resolveSheetRequest({ surface: 'image', prompt: 'Icons', output: 'a-sheet.png', sheet: { columns: 2, rows: 1, match: ['a.png'] } }, 'openai')).toMatchObject({ ok: false, message: expect.stringMatching(/match goes with frames/) });
    expect(imageSheetCliRequestOptions({ sheet: '4x2', frames: true, match: 'a-1.png, a-2.png' })).toEqual({ sheet: { columns: 4, rows: 2, frames: true, match: ['a-1.png', 'a-2.png'] } });
  });

  it('refuses a sheet it cannot make, before anything is generated', () => {
    const base = { surface: 'image', model: 'custom-image', prompt: 'Icons', output: 'assets/icons/set-sheet.png' };
    expect(resolveSheetRequest({ ...base, sheet: { columns: 5, rows: 5 } }, 'openai')).toMatchObject({ ok: false, message: expect.stringMatching(/2 to 16 cells/) });
    expect(resolveSheetRequest({ ...base, sheet: { columns: 2, rows: 1, names: ['a', 'b', 'c'] } }, 'openai')).toMatchObject({ ok: false, message: expect.stringMatching(/3 names for 2 cells/) });
    expect(resolveSheetRequest({ ...base, sheet: { columns: 2, rows: 1, names: ['../a', 'b'] } }, 'openai')).toMatchObject({ ok: false });
    expect(resolveSheetRequest({ ...base, sheet: { columns: 2, rows: 1, names: ['set-sheet', 'b'] } }, 'openai')).toMatchObject({ ok: false });
    expect(resolveSheetRequest({ ...base, output: undefined, sheet: { columns: 2, rows: 1 } }, 'openai')).toMatchObject({ ok: false, message: expect.stringMatching(/--output/) });
    expect(resolveSheetRequest({ ...base, surface: 'audio', sheet: { columns: 2, rows: 1 } }, 'openai')).toMatchObject({ ok: false });
    // Hosted and Codex render only 1:1, 3:2 and 2:3.
    const hosted = resolveSheetRequest({ ...base, sheet: { columns: 4, rows: 2 } }, 'openpixo');
    expect(hosted).toMatchObject({ ok: true, body: { aspect: '3:2' } });
  });
});

describe('the tool facts note', () => {
  it('says what was rendered, what it became and what it cost, and nothing else', () => {
    expect(imageGenerationNote({ renderedWidth: 1024, renderedHeight: 1024, width: 64, height: 64, creditsCharged: 4 }))
      .toBe('rendered 1024x1024, resized to 64x64, 4 credits; small images in one style cost less made together as one sheet (--sheet).');
    expect(imageGenerationNote({ renderedWidth: 1536, renderedHeight: 1024, width: 1536, height: 1024 })).toBe('rendered 1536x1024.');
    expect(imageGenerationNote({ renderedWidth: 1536, renderedHeight: 1024, width: 1536, height: 1024, creditsCharged: 4, sheet: { columns: 3, rows: 2, frames: false, cellWidth: 512, cellHeight: 512 },
      pieces: [{ cell: 1, name: 'a.png', width: 64, height: 64 }, { cell: 2, name: 'b.png', width: 64, height: 64 }] }))
      .toBe('rendered 1536x1024 as one sheet, cut into 2 pieces of 64x64, 4 credits for all 2.');
    expect(imageGenerationNote({})).toBeUndefined();
  });

  it('says when the render lost its edges to fit the final shape', () => {
    expect(imageGenerationNote({ renderedWidth: 1024, renderedHeight: 1536, width: 864, height: 1536 }))
      .toBe('rendered 1024x1536, left and right edges trimmed 80px each to fit 864x1536.');
    expect(imageGenerationNote({ renderedWidth: 1024, renderedHeight: 1536, width: 576, height: 1024 }))
      .toBe('rendered 1024x1536, left and right edges trimmed 80px each to fit 576x1024.');
    expect(imageGenerationNote({ renderedWidth: 1536, renderedHeight: 1024, width: 1536, height: 864 }))
      .toBe('rendered 1536x1024, top and bottom edges trimmed 80px each to fit 1536x864.');
    // Painted letterbox bars were cut away, so nothing of the picture was lost.
    expect(imageGenerationNote({ renderedWidth: 1536, renderedHeight: 1024, width: 1536, height: 864, letterboxed: true }))
      .toBe('rendered 1536x1024, letterbox bars removed to fit 1536x864.');
    // A transparent subject is fitted whole, never cut.
    expect(imageGenerationNote({ renderedWidth: 1024, renderedHeight: 1536, width: 864, height: 1536, transparent: true }))
      .toBe('rendered 1024x1536, resized to 864x1536.');
  });

  it('says where a figure stands, because each pose leaves another strip under its feet', () => {
    const pose = { renderedWidth: 1024, renderedHeight: 1536, width: 512, height: 768, transparent: true };
    expect(imageGenerationNote({ ...pose, drawn: { left: 0, top: 180, width: 512, height: 408 } }))
      .toBe("rendered 1024x1536, resized to 512x768. The drawing is 512x408 of that, with 180px (23%) empty under it: what stands on the ground stands on row 588, not on the picture's lower edge.");
    // Feet on the lower edge, or an icon that stands on nothing, need no word.
    expect(imageGenerationNote({ ...pose, drawn: { left: 40, top: 0, width: 432, height: 768 } })).toBe('rendered 1024x1536, resized to 512x768.');
    expect(imageGenerationNote({ ...pose, width: 128, height: 128, drawn: { left: 0, top: 40, width: 128, height: 48 } })).not.toContain('empty');
    expect(imageGenerationNote({ renderedWidth: 1536, renderedHeight: 1024, sheet: { columns: 2, rows: 1, frames: false, cellWidth: 768, cellHeight: 1024 }, pieces: [
      { cell: 1, name: 'art/stand.png', width: 512, height: 512, drawn: { left: 128, top: 0, width: 256, height: 512 } },
      { cell: 2, name: 'art/lunge.png', width: 512, height: 512, drawn: { left: 0, top: 120, width: 512, height: 272 } }] }))
      .toBe('rendered 1536x1024 as one sheet, cut into 2 pieces of 512x512. Empty rows under the drawing, so what stands on the ground stands that much higher: lunge.png 120px.');
  });
});
