import { link, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameHudPreviewResponse } from '@openpixo/contracts';
import { detectEngineProfile } from '../../../src/game/engine-detect.js';
import { applyHud } from '../../../src/game/hud/apply.js';
import type { HudReceipts } from '../../../src/game/hud/receipts.js';
import { daemonFileWritesForRun } from '../../../src/projects/run-file-writes.js';
import { toolTokenRegistry } from '../../../src/tool-tokens.js';
import { GODOT, PHASER_JS, PHASER_TS, everything, hudApp, type HudApp } from './hud-app.js';

let app: HudApp;
beforeAll(async () => { app = await hudApp(); });
afterAll(() => app.close());

const CODE = 'src/pixo-labels.ts', STYLE = 'public/hud/damage-numbers.json';
const settings = async (dir: string, file = STYLE) => JSON.parse(await readFile(path.join(dir, file), 'utf8')) as Record<string, unknown>;
const changes = (files: readonly { file: string; change: string }[]) => Object.fromEntries(files.map(one => [one.file, one.change]));
const edit = async (dir: string, file: string, change: (text: string) => string) => writeFile(path.join(dir, file), change(await readFile(path.join(dir, file), 'utf8')));

describe('putting a HUD preset into a game', () => {
  it('adds code and settings to a TypeScript game, does nothing the second time, and takes it all back', async () => {
    const dir = await app.game('fresh', PHASER_TS), before = await everything(dir), done = await app.apply('fresh', { preset: 'duel' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(changes(done.body.files)).toEqual({ [CODE]: 'added', [STYLE]: 'added' });
    expect(done.body).toMatchObject({ preset: 'duel', part: 'damage-numbers', version: 1, dryRun: false, used: false, needs: ['accepted-hit-event', 'target-place', 'game-clock', 'restart'], undo: { preset: 'duel', files: [CODE, STYLE] } });
    expect(done.body.files[0]!.diff).toMatch(/^@@ -0,0 \+1,\d+ @@ a new file with \d+ lines$/);
    expect(done.body.example).toContain("import { phaserLabels } from './pixo-labels';");
    expect(done.body.example).toContain("this.load.json('damage-numbers', 'hud/damage-numbers.json');");
    expect(await settings(dir)).toMatchObject({ preset: 'duel', version: 1, mergeMs: 0, lifetimeMs: 700 });
    expect(await readFile(path.join(dir, CODE), 'utf8')).toMatch(/^\/\/ Added by "pixo game hud apply".*sha256=[0-9a-f]{64}.*\n/);

    const after = await everything(dir), again = await app.apply('fresh', { preset: 'duel' });
    expect(changes(again.body.files)).toEqual({ [CODE]: 'unchanged', [STYLE]: 'unchanged' });
    expect(again.body.undo).toEqual(done.body.undo);
    expect(await everything(dir)).toEqual(after);

    expect((await app.list('fresh')).body.installed).toEqual([{ part: 'damage-numbers', preset: 'duel', faults: [], used: false, style: { file: STYLE, state: 'current' }, code: { file: CODE, state: 'current' } }]);
    expect((await app.undo('fresh')).body).toEqual({ preset: 'duel', files: [{ file: CODE, change: 'removed' }, { file: STYLE, change: 'removed' }] });
    expect(await everything(dir)).toEqual(before);
    // The folder was made for the settings, `src` was not.
    await expect(stat(path.join(dir, 'public'))).rejects.toThrow();
    expect((await app.undo('fresh', undefined, { id: 7 })).status).toBe(400);
    const twice = await app.undo('fresh');
    expect(twice.status).toBe(409);
    expect(twice.body.error?.message).toBe('There is nothing to take back.');
  });

  it('writes plain JavaScript beside the page of a game without a build step', async () => {
    const dir = await app.game('plain', PHASER_JS), done = await app.apply('plain', { preset: 'hearts' });
    expect(changes(done.body.files)).toEqual({ 'pixo-health.js': 'added', 'hud/hearts.json': 'added' });
    expect(done.body.example).toContain("from './pixo-health.js'");
    expect(await readFile(path.join(dir, 'pixo-health.js'), 'utf8')).not.toContain('export interface');
  });

  it('works in an imported project, in its own folder', async () => {
    const baseDir = path.join(app.root, 'elsewhere'), dir = await app.game('imported', PHASER_TS, { baseDir });
    expect(dir).toBe(baseDir);
    expect((await app.apply('imported', { preset: 'trail' })).status).toBe(200);
    expect(Object.keys(await everything(baseDir))).toEqual(expect.arrayContaining(['src/pixo-health.ts', 'public/hud/health-bar.json']));
    expect(changes((await app.undo('imported')).body.files)).toEqual({ 'src/pixo-health.ts': 'removed', 'public/hud/health-bar.json': 'removed' });
  });

  it('puts both files into one folder of a Godot game, and offers it only what Godot can show', async () => {
    const dir = await app.game('godot', GODOT), list = (await app.list('godot')).body;
    expect(list.engine).toBe('godot');
    expect(list.presets.map(one => one.id)).toEqual(['duel', 'crowd']);
    const done = await app.apply('godot', { preset: 'crowd' });
    expect(changes(done.body.files)).toEqual({ 'hud/pixo_labels.gd': 'added', 'hud/damage-numbers.json': 'added' });
    expect(done.body.example).toContain('numbers.setup(null,');
    expect(done.body.steps.join('\n')).toContain('openpixo_state()');
    await writeFile(path.join(dir, 'main.gd'), 'extends Node2D\nvar numbers := PixoLabels.new()\n');
    expect((await app.list('godot')).body.installed[0]).toMatchObject({ part: 'damage-numbers', preset: 'crowd', used: true });
    const wrong = await app.apply('godot', { preset: 'trail' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error?.message).toBe('The HUD preset "trail" works in Phaser, not in Godot.');
  });

  it('switches between presets while nobody edited the settings, and takes back only the last step', async () => {
    const dir = await app.game('switch', PHASER_TS);
    await app.apply('switch', { preset: 'duel' });
    // Git may have changed the line ends meanwhile.
    await edit(dir, STYLE, text => text.replaceAll('\n', '\r\n'));
    const first = (await app.list('switch')).body.undo!, before = await readFile(path.join(dir, STYLE)), done = await app.apply('switch', { preset: 'crowd' });
    expect(changes(done.body.files)).toEqual({ [CODE]: 'unchanged', [STYLE]: 'updated' });
    expect(done.body.files[1]!.diff).toContain('-  "preset": "duel",\n+  "preset": "crowd",');
    expect(done.body.undo?.files).toEqual([STYLE]);
    expect(await settings(dir)).toMatchObject({ preset: 'crowd', mergeMs: 150 });
    // Somebody who still looks at the step before does not take this one back.
    expect((await app.undo('switch', undefined, { id: first.id })).body.error).toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('since: crowd') });
    expect(await settings(dir)).toMatchObject({ preset: 'crowd' });
    expect(changes((await app.undo('switch', undefined, { id: done.body.undo!.id })).body.files)).toEqual({ [STYLE]: 'restored' });
    expect((await readFile(path.join(dir, STYLE))).equals(before)).toBe(true);
    expect((await app.undo('switch')).status).toBe(409);
  });

  it('leaves edited code and edited settings alone, and takes only the settings back to a preset when told to', async () => {
    const dir = await app.game('edited', PHASER_TS);
    await app.apply('edited', { preset: 'duel' });
    await edit(dir, CODE, text => `${text}// mine\n`);
    await edit(dir, STYLE, text => text.replace('"lifetimeMs": 700', '"lifetimeMs": 950').replace('{', '{\n  "ink": "#fff",'));
    const before = await everything(dir);
    expect((await app.list('edited')).body).toMatchObject({ undo: null, installed: [{ preset: 'duel', faults: [], style: { state: 'edited' }, code: { state: 'edited' } }] });
    for (const preset of ['duel', 'crowd']) {
      const done = await app.apply('edited', { preset });
      expect(changes(done.body.files)).toEqual({ [CODE]: 'kept', [STYLE]: 'kept' });
      expect(done.body.files.map(one => one.diff)).toEqual(['', '']);
      expect(done.body.steps[0]).toContain(`${STYLE} was edited in this game`);
    }
    expect(await everything(dir)).toEqual(before);

    const replaced = await app.apply('edited', { preset: 'crowd', replaceStyle: true });
    expect(changes(replaced.body.files)).toEqual({ [CODE]: 'kept', [STYLE]: 'updated' });
    // A field that only the game knows is no setting of ours to throw away.
    expect(await settings(dir)).toMatchObject({ preset: 'crowd', lifetimeMs: 600, ink: '#fff' });
    expect(changes((await app.apply('edited', { preset: 'duel' })).body.files)[STYLE]).toBe('updated');
    await app.undo('edited');
    expect(await settings(dir)).toMatchObject({ preset: 'crowd', ink: '#fff' });
  });

  it('takes back what is still as it was written, and names what somebody changed since', async () => {
    const dir = await app.game('half', PHASER_TS);
    await app.apply('half', { preset: 'duel' });
    await edit(dir, STYLE, text => text.replace('700', '800'));
    await writeFile(path.join(dir, 'public/hud/mine.json'), '{}');
    expect((await app.list('half')).body.undo?.files).toEqual([CODE]);
    expect(changes((await app.undo('half')).body.files)).toEqual({ [CODE]: 'removed', [STYLE]: 'kept' });
    expect(await settings(dir)).toMatchObject({ lifetimeMs: 800 });
    expect(await readFile(path.join(dir, 'public/hud/mine.json'), 'utf8')).toBe('{}');
  });

  it('only shows what would change when asked for a dry run', async () => {
    const dir = await app.game('dry', PHASER_TS), before = await everything(dir), dry = await app.apply('dry', { preset: 'duel', dryRun: true });
    expect(dry.body).toMatchObject({ dryRun: true, undo: null });
    expect(await everything(dir)).toEqual(before);
    expect((await app.undo('dry')).status).toBe(409);
    const real = await app.apply('dry', { preset: 'duel' });
    expect({ ...real.body, undo: null, dryRun: true }).toEqual(dry.body);
    const dryAgain = await app.apply('dry', { preset: 'crowd', dryRun: true });
    expect(changes(dryAgain.body.files)[STYLE]).toBe('updated');
    expect(dryAgain.body.undo).toEqual(real.body.undo);
    expect(await settings(dir)).toMatchObject({ preset: 'duel' });
  });

  it('says what is wrong with broken settings, and repairs them only when told to', async () => {
    const dir = await app.game('broken', { ...PHASER_TS, [STYLE]: '{ "preset": "duel", ' });
    expect((await app.list('broken')).body.installed).toEqual([{ part: 'damage-numbers', preset: null, faults: ['The file is no readable JSON object.'], used: false, style: { file: STYLE, state: 'edited' }, code: { file: CODE, state: 'missing' } }]);
    expect((await app.ask('broken', 'preview', { presets: ['current'] })).body.error?.message).toContain(`${STYLE} cannot be shown.`);
    const kept = await app.apply('broken', { preset: 'duel' });
    expect(changes(kept.body.files)).toEqual({ [CODE]: 'added', [STYLE]: 'kept' });
    expect(kept.body.steps[0]).toContain('It needs a repair first: The file is no readable JSON object.');
    await writeFile(path.join(dir, STYLE), JSON.stringify({ preset: 'duel', version: 1, shows: 'hp-lost' }));
    expect((await app.list('broken')).body.installed[0]!.faults).toContain('mergeMs must be a number from 0 to 1000.');
    await app.apply('broken', { preset: 'duel', replaceStyle: true });
    expect((await app.list('broken')).body.installed[0]).toMatchObject({ faults: [], style: { state: 'current' } });
  });

  it('recognises what an older version wrote, and updates it', async () => {
    const dir = await app.game('old', PHASER_TS);
    await app.apply('old', { preset: 'duel' });
    await app.presets(manifest => { manifest.version = 2; manifest.presets[0]!.style.lifetimeMs = 750; });
    await edit(app.sdkDir, 'openpixo-hud/web/pixo-labels.ts', text => `${text}// newer\n`);
    expect((await app.list('old')).body.installed[0]).toMatchObject({ style: { state: 'outdated' }, code: { state: 'outdated' } });
    const done = await app.apply('old', { preset: 'duel' });
    expect(changes(done.body.files)).toEqual({ [CODE]: 'updated', [STYLE]: 'updated' });
    expect(await settings(dir)).toMatchObject({ version: 2, lifetimeMs: 750 });
    await app.undo('old');
    expect(await settings(dir)).toMatchObject({ version: 1, lifetimeMs: 700 });
    await app.presets(manifest => { manifest.version = 1; manifest.presets[0]!.style.lifetimeMs = 700; });
    await edit(app.sdkDir, 'openpixo-hud/web/pixo-labels.ts', text => text.replace('// newer\n', ''));
  });

  it('tells a bar from hearts, which share one file of code', async () => {
    const dir = await app.game('health', PHASER_TS);
    await app.apply('health', { preset: 'crisp' });
    await app.apply('health', { preset: 'hearts' });
    await writeFile(path.join(dir, 'src/main.ts'), "import { phaserHealthBar } from './pixo-health';\n");
    await writeFile(path.join(dir, 'src/main.test.ts'), "import { phaserHearts } from './pixo-health';\n");
    expect((await app.list('health')).body.installed.map(one => [one.part, one.preset, one.used])).toEqual([['health-bar', 'crisp', true], ['hearts', 'hearts', false]]);
    // The bar still draws with that code.
    expect(changes((await app.undo('health')).body.files)).toEqual({ 'public/hud/hearts.json': 'removed' });
    expect((await app.ask('health', 'preview', { presets: ['current'] })).status).toBe(200);
  });

  it('puts every file back when it cannot finish', async () => {
    const dir = await app.game('unlucky', { ...PHASER_TS, [STYLE]: '{ "mine": true }' }), before = await everything(dir);
    const receipts = { read: () => ({ last: null, written: [] }), keep: () => { throw new Error('The disk is full'); } } as unknown as HudReceipts;
    const game = { projectDir: dir, sdkDir: app.sdkDir, profile: detectEngineProfile(dir, { resolveOnPath: () => null }) };
    await expect(applyHud(game, receipts, 'unlucky', { preset: 'duel', replaceStyle: true })).rejects.toThrow('The disk is full');
    await expect(applyHud(game, receipts, 'unlucky', { preset: 'hearts' })).rejects.toThrow('The disk is full');
    expect(await everything(dir)).toEqual(before);
  });

  it('forgets a deleted game', async () => {
    await app.game('gone', PHASER_TS);
    await app.apply('gone', { preset: 'duel' });
    expect(app.remove('gone')).toEqual([]);
  });
});

describe('what it refuses', () => {
  it('writes nothing when one of the places leaves the project or cannot hold a file', async () => {
    const outside = path.join(app.root, 'outside'), dir = await app.game('linked', PHASER_TS);
    await mkdir(outside);
    await symlink(outside, path.join(dir, 'public'), 'junction');
    const before = (await app.apply('linked', { preset: 'duel' }));
    expect(before.status).toBe(403);
    expect(Object.keys(await everything(dir)).filter(file => /pixo|hud/.test(file))).toEqual([]);
    expect(await everything(outside)).toEqual({});

    await rm(path.join(dir, 'public'), { recursive: true });
    await mkdir(path.join(dir, 'public'));
    await writeFile(path.join(dir, 'public/hud'), 'a file');
    const blocked = await app.apply('linked', { preset: 'duel' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error?.message).toBe(`public/hud is a file, so ${STYLE} cannot be put into it.`);
    await rm(path.join(dir, 'public/hud'));
    await mkdir(path.join(dir, STYLE), { recursive: true });
    expect((await app.apply('linked', { preset: 'duel' })).body.error?.message).toBe(`${STYLE} is a folder.`);
    expect(Object.keys(await everything(dir)).filter(file => /pixo|hud/.test(file))).toEqual([]);
  });

  it('takes nothing back through a link that was put there since', async () => {
    const dir = await app.game('swapped', PHASER_TS);
    await app.apply('swapped', { preset: 'duel' });
    const target = path.join(app.root, 'kept.json');
    await writeFile(target, await readFile(path.join(dir, STYLE)));
    await rm(path.join(dir, STYLE));
    await link(target, path.join(dir, STYLE));
    expect((await app.undo('swapped')).status).toBe(403);
    expect(await readFile(target, 'utf8')).toContain('"preset": "duel"');
    expect(await readFile(path.join(dir, CODE), 'utf8')).toContain('createCombatLabels');
  });

  it('answers unknown presets, scenarios and requests in plain words', async () => {
    await app.game('asked', PHASER_TS);
    const said = async (url: string, body: unknown) => { const { status, body: { error } } = await app.ask('asked', url, body); return [status, error?.message]; };
    expect(await said('apply', { preset: 'sparkles' })).toEqual([404, 'There is no HUD preset "sparkles". Use one of duel, crowd, trail, crisp, hearts.']);
    expect(await said('apply', { preset: '../duel' })).toEqual([400, 'Name one HUD preset.']);
    expect(await said('apply', { preset: 'current' })).toEqual([400, 'Name one HUD preset.']);
    expect(await said('preview', { presets: ['duel', 'trail'] })).toEqual([400, 'Compare damage numbers with damage numbers, and health with health.']);
    expect(await said('preview', { presets: ['current'] })).toEqual([404, 'This game has no HUD settings yet. Name a preset.']);
    expect(await said('preview', { presets: ['duel'], scenario: 'siege' })).toEqual([400, expect.stringContaining('There is no scenario "siege".')]);
  });

  it('has no presets for an engine without an adapter, and no error either', async () => {
    await app.game('three', { 'package.json': JSON.stringify({ dependencies: { three: '0.170.0' } }) });
    expect((await app.list('three')).body).toMatchObject({ engine: 'threejs', presets: [], installed: [], undo: null });
    expect((await app.apply('three', { preset: 'duel' })).status).toBe(400);
  });
});

describe('a preview', () => {
  it('shows the settings in the game beside a preset and writes nothing', async () => {
    const dir = await app.game('looked', PHASER_TS);
    await app.apply('looked', { preset: 'duel' });
    await app.apply('looked', { preset: 'trail' });
    await edit(dir, STYLE, text => text.replace('"risePx": 24', '"risePx": 40'));
    const before = await everything(dir), { status, body } = await app.ask<GameHudPreviewResponse>('looked', 'preview', { presets: ['current', 'crowd'], scenario: 'flurry' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ fixture: true, scenario: 'flurry', sides: [{ preset: 'current', part: 'damage-numbers', style: { risePx: 40 } }, { preset: 'crowd' }] });
    expect(body.sides[0]!.style).not.toHaveProperty('preset');
    expect(body.picture).toBeUndefined();
    expect(await everything(dir)).toEqual(before);
    const two = await app.ask('looked', 'preview', { presets: ['current'] });
    expect([two.status, two.body.error?.message]).toEqual([400, 'This game has settings for damage-numbers and health-bar. Name a preset of the one to look at beside "current".']);
  });
});

describe('an agent', () => {
  const token = (projectId: string, more = {}) => toolTokenRegistry.mint({ runId: `run-${projectId}`, projectId, ...more }).token;

  it('puts a preset into its own game and takes it back, and its run owns those files', async () => {
    const dir = await app.game('agent', PHASER_TS);
    expect((await app.apply('agent', { preset: 'duel' }, token('agent'))).status).toBe(200);
    expect(daemonFileWritesForRun('run-agent')).toEqual([path.resolve(dir, CODE), path.resolve(dir, STYLE)]);
    expect((await app.undo('agent', token('agent'))).status).toBe(200);
  });

  it('is refused with the token of another game, one without the operation, and a dead one', async () => {
    const dir = await app.game('guarded', PHASER_TS), before = await everything(dir);
    for (const bad of [token('agent'), token('guarded', { allowedOperations: ['game:verify'] }), token('guarded', { ttlMs: 1, nowMs: Date.now() - 60_000 })]) {
      expect((await app.apply('guarded', { preset: 'duel' }, bad)).status).toBe(403);
      expect((await app.undo('guarded', bad)).status).toBe(403);
    }
    expect((await app.ask('guarded', 'preview', { presets: ['duel'] }, token('agent'))).status).toBe(403);
    expect(await everything(dir)).toEqual(before);
  });

  it('may look at presets while the plan is open, and changes nothing before the user approves it', async () => {
    const dir = await app.game('planned', PHASER_TS, { gamePlan: { status: 'planning' } } as never), before = await everything(dir);
    expect((await app.ask('planned', 'preview', { presets: ['duel'] }, token('planned'))).status).toBe(200);
    for (const answer of [await app.apply('planned', { preset: 'duel' }, token('planned')), await app.apply('planned', { preset: 'duel', dryRun: true }, token('planned')), await app.undo('planned', token('planned'))]) {
      expect(answer.status).toBe(409);
      expect(answer.body.error).toMatchObject({ code: 'GAME_PLAN_NOT_APPROVED', message: 'Changing the HUD waits until the user approves the plan' });
    }
    expect(await everything(dir)).toEqual(before);
  });

  it('does one apply after the other', async () => {
    const dir = await app.game('both', PHASER_TS), done = await Promise.all(['duel', 'crowd', 'duel', 'crowd'].map(preset => app.apply('both', { preset }, token('both'))));
    expect(done.map(one => one.status)).toEqual([200, 200, 200, 200]);
    expect(done.flatMap(one => one.body.files).some(one => one.change === 'kept')).toBe(false);
    expect((await app.list('both')).body.installed[0]!.style.state).toBe('current');
    expect(Object.keys(await everything(dir)).filter(file => file.endsWith('.tmp'))).toEqual([]);
  });
});
