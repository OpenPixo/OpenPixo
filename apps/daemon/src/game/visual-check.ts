import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GAME_PICTURE_ASSET_DIR, GAME_VISUAL_FILE, PRODUCT_CLI_NAME, isGamePictureName, parseGameCompareTarget, type GameDrawing, type GamePictureScene, type GameVisualReport } from '@openpixo/contracts';
import { cutScreenFiles } from './picture/screen.js';

type Dict = Record<string, unknown>;
const record = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,63}$/i.test(v);
const size = (v: unknown): v is number => Number.isInteger(v) && Number(v) > 0 && Number(v) <= 8192;
const tuple = (v: unknown): v is [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every(n => Number.isInteger(n) && n >= 0 && n <= 8192);

async function fileInside(root: string, name: string, limit: number) {
  const file = await realpath(path.join(root, name));
  const rel = path.relative(root, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Asset outside the game');
  const info = await stat(file);
  if (!info.isFile() || info.nlink !== 1 || info.size > limit) throw new Error('Invalid or oversized visual asset');
  return readFile(file);
}

// Ignore a few stray pixels at a neighbouring cell's edge. Airborne actions are
// excluded by declaring only the grounded idle prefix of a horizontal strip.
async function baselineSpread(image: ReturnType<typeof sharp>, frameWidth: number, count: number, idle: number) {
  const { data, info } = await image.ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
  const bottoms: number[] = [];
  for (let i = 0; i < idle; i++) {
    let bottom = -1, continuous = 0;
    const depth = Math.min(3, info.height);
    for (let y = info.height - 1; y >= 0; y--) {
      const offset = y * count * frameWidth + i * frameWidth;
      let solid = 0;
      for (let x = 0; x < frameWidth; x++) if (data[offset + x]! >= 128) solid++;
      continuous = solid >= Math.max(1, frameWidth * 0.03) ? continuous + 1 : 0;
      if (continuous >= depth) { bottom = y + depth - 1; break; }
    }
    if (bottom < 0) throw new Error('empty idle frame');
    bottoms.push(bottom);
  }
  return Math.max(...bottoms) - Math.min(...bottoms);
}

/**
 * Whether the starter's visual kit drew this screen. It then measured the report's `issues`. A game that
 * writes the report itself has measured nothing, whatever its list says. The kit's textures are named
 * `visual/<screen>/<part>/<state>`, which shows from outside, so the game's word is not needed.
 */
function drawnByKit(drawing: GameDrawing, screen: string, parts: readonly string[]): boolean {
  const names = drawing.items.filter(item => item.kind === 'picture').map(item => item.name);
  // The outside look leaves out what is nearly transparent, so not every part has to be found.
  return parts.filter(part => names.some(name => name.startsWith(`visual/${screen}/${part}/`))).length * 2 > parts.length;
}

export async function auditVisualScreen(projectDir: string, probe: string | undefined, compare?: string,
  requiredTarget?: string, drawing: GameDrawing | null = null): Promise<GameVisualReport | undefined> {
  const root = await realpath(projectDir);
  const issues: string[] = [];
  const issue = (message: string) => { if (issues.length < 20) issues.push(message.slice(0, 240)); };
  const hash = createHash('sha256');
  // The same bytes again, by part, so a stale first-screen proof can say what changed.
  // `revision` stays the single hash it always was, or every recorded proof would go stale.
  const parts = { inventory: createHash('sha256'), target: requiredTarget ? createHash('sha256') : null, images: createHash('sha256') };
  let partsReached = false;
  const feed = (part: 'inventory' | 'target' | 'images', data: string | Buffer) => { hash.update(data); parts[part]?.update(data); };
  let screen = 'unknown', target = compare ?? requiredTarget ?? '';
  let rendered: string[] = [], measured: boolean | undefined, partsOnly = false;
  const report = (): GameVisualReport => ({ screen, target, visible: rendered, issues, ...(measured === undefined ? {} : { measured }), ...(partsOnly ? { partsOnly } : {}), revision: hash.digest('hex'),
    ...(partsReached ? { parts: { inventory: parts.inventory.digest('hex'), ...(parts.target ? { target: parts.target.digest('hex') } : {}),
      images: parts.images.digest('hex') } } : {}) });
  try {
    let raw: Buffer;
    try { raw = await fileInside(root, GAME_VISUAL_FILE, 256 * 1024); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !requiredTarget && !probe) return;
      throw new Error('Missing or invalid ' + GAME_VISUAL_FILE);
    }
    const plan: unknown = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/u, ''));
    if (!record(plan) || plan.version !== 1 || !size(plan.width) || !size(plan.height) ||
        !Array.isArray(plan.screens) || plan.screens.length > 48) throw new Error('Invalid screen inventory');
    if (!plan.screens.length && !requiredTarget && !probe) return;
    const live: unknown = probe && probe.length <= 16384 ? JSON.parse(probe) : null;
    if (!record(live) || !id(live.screen) || !Array.isArray(live.visible) || !live.visible.every(id)
      || !Array.isArray(live.issues) || !live.issues.every(s => typeof s === 'string')) {
      throw new Error('Missing live screen evidence. Mount the visual kit in the running scene.');
    }
    screen = live.screen;
    for (const message of live.issues) issue(message);
    const visible = new Set<string>(live.visible);
    rendered = [...visible].slice(0, 128);
    const matches = plan.screens.filter(s => record(s) && s.id === screen);
    const current = matches[0], cut = record(current) && typeof current.picture === 'string' && isGamePictureName(current.picture) ? current.picture : null;
    const components = record(current) && !cut && Array.isArray(current.components) ? current.components : [];
    if (matches.length !== 1 || !record(current) || (!cut && !components.length) || components.length > 128) throw new Error('Missing or duplicate screen inventory for ' + screen);
    target = parseGameCompareTarget(current.target);
    if (compare && target !== compare) issue('The captured screen does not match the requested target.');
    if (requiredTarget && (plan.screens[0]?.target !== requiredTarget ||
      (target === requiredTarget && current !== plan.screens[0]))) issue('The first screen must match the approved concept.');
    feed('inventory', JSON.stringify([plan.width, plan.height, current]));
    partsReached = true;
    if (requiredTarget) {
      try { feed('target', await fileInside(root, target, 25 * 1024 * 1024)); }
      catch { issue('Missing or invalid visual target ' + target); }
    }
    if (cut) {
      // Built from its cut picture: the cut says what the screen holds, and the capture shows whether it is there.
      const read = (name: string) => fileInside(root, name, 32 * 1024 * 1024);
      try {
        const scene = JSON.parse((await read(`${GAME_PICTURE_ASSET_DIR}/${cut}/scene.json`)).toString('utf8')) as GamePictureScene;
        for (const name of cutScreenFiles(cut, scene)) feed('images', await read(name));
      } catch { issue(`The cut picture ${cut} is incomplete. Run "${PRODUCT_CLI_NAME} game picture ${cut}" again.`); }
    }
    // The parts of a cut picture are compared with it from outside. Elsewhere only the kit knows its own layout.
    partsOnly = cut !== null;
    if (drawing) measured = cut !== null || drawnByKit(drawing, screen, components.flatMap(item => record(item) && id(item.id) && visible.has(item.id) ? [item.id] : []));
    const seen = new Set<string>();
    let bytes = 0, files = 0;
    for (const item of components) {
      if (!record(item) || !id(item.id) || seen.has(item.id) || !tuple(item.bounds) || !record(item.states)
        || !Object.hasOwn(item.states, 'normal') || Object.keys(item.states).length > 12
        || !['contain', 'cover', 'exact', 'nine'].includes(String(item.fit))) throw new Error('Invalid component in ' + screen);
      const key = item.id;
      seen.add(key);
      if (!visible.has(key)) issue(key + ' is not visible in the captured scene');
      const [x,y,w,h] = item.bounds;
      if (!w || !h || x + w > plan.width || y + h > plan.height) issue(key + ' is outside the screen');
      const frames = item.frames ?? 1, idle = item.idle ?? 0;
      if (!size(frames) || frames > 64 || (idle !== 0 && (!size(idle) || idle > frames))) throw new Error('Invalid frames for ' + key);
      if (item.kind === 'button') {
        const skins = new Set<string>();
        for (const state of ['normal', 'hover', 'pressed', 'disabled']) {
          const skin = item.states[state];
          if (!Object.hasOwn(item.states, state)) issue(key + ' is missing its ' + state + ' skin');
          if (typeof skin === 'string') {
            const normalized = process.platform === 'win32' ? skin.toLowerCase() : skin;
            if (skins.has(normalized)) issue(key + ' needs distinct button skin files for ' + state);
            skins.add(normalized);
          }
        }
      }
      for (const [state, source] of Object.entries(item.states)) {
        if (!id(state) || ++files > 192 || bytes > 96 * 1024 * 1024) throw new Error('Invalid state or excessive assets for one screen');
        try {
          const name = parseGameCompareTarget(source);
          if (name !== source || /[:?#%]/.test(name)) throw new Error('invalid asset path');
          const data = await fileInside(root, 'public/' + name, 16 * 1024 * 1024);
          bytes += data.length;
          feed('images', data);
          const image = sharp(data, { limitInputPixels: 16_777_216 });
          const meta = await image.metadata();
          const fw = meta.width / frames, fh = meta.height;
          if (!Number.isInteger(fw)) throw new Error('incomplete frame');
          if (item.fit === 'exact' && Math.abs(w * fh / (h * fw) - 1) > 0.02) issue(key + ' would distort ' + name);
          if (item.fit === 'nine') {
            const m = item.slice;
            if (frames !== 1 || !tuple(m) || m[0]+m[2] >= Math.min(fw,w) || m[1]+m[3] >= Math.min(fh,h)) issue(key + ' has invalid nine-slice margins');
          }
          if (idle) {
            if (await baselineSpread(image, fw, frames, idle) > Math.max(2, fh * 0.03)) issue(key + ' idle baseline jumps in ' + name);
          } else if (state === 'normal' && frames === 1 && (meta.pages ?? 1) === 1 && meta.hasAlpha) {
            // Phaser can report a visible object with a blank texture. Alternate states and animation frames may fade out.
            const alpha = await image.extractChannel('alpha').raw().toBuffer();
            if (alpha.every(value => value === 0)) issue(key + ' has a fully transparent normal skin in ' + name);
          }
        } catch { issue(key + ' missing or invalid asset ' + String(source)); }
      }
    }
  } catch (error) { issue(error instanceof Error ? error.message : 'Invalid visual inventory'); }
  return report();
}

export function checkedVisualReport(input: unknown): GameVisualReport {
  if (!record(input) || !id(input.screen) || typeof input.revision !== 'string' || !/^[a-f0-9]{64}$/.test(input.revision)
    || !Array.isArray(input.issues) || input.issues.length > 20 || !input.issues.every(s => typeof s === 'string' && s.length <= 240)) {
    throw new Error('Invalid visual report');
  }
  if (!Array.isArray(input.visible) || input.visible.length > 128 || !input.visible.every(id)) throw new Error('Invalid component IDs');
  if ([input.measured, input.partsOnly].some(value => value !== undefined && typeof value !== 'boolean')) throw new Error('Invalid visual report');
  const hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  const parts = input.parts;
  if (parts !== undefined && (!record(parts) || !hex(parts.inventory) || !hex(parts.images) || (parts.target !== undefined && !hex(parts.target))
    || Object.keys(parts).some(key => !['inventory', 'target', 'images'].includes(key)))) throw new Error('Invalid visual report');
  return { screen: input.screen, revision: input.revision, issues: input.issues, visible: input.visible,
    target: input.target === '' && input.issues.length ? '' : parseGameCompareTarget(input.target),
    ...(input.measured === undefined ? {} : { measured: input.measured as boolean }),
    ...(input.partsOnly ? { partsOnly: true } : {}),
    ...(record(parts) ? { parts: { inventory: parts.inventory as string, ...(parts.target !== undefined ? { target: parts.target as string } : {}),
      images: parts.images as string } } : {}) };
}
