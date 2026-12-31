import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { GAME_EFFECT_GLOW, gameEffectFaults, gameEffectParts, type GameEffect } from '@openpixo/contracts';
import type { Effect, EffectStage, PixoEffects as Player } from '../../../../../game-sdk/openpixo-effects/web/pixo-effects.js';

const sdk = path.resolve(import.meta.dirname, '../../../../../game-sdk/openpixo-effects');
const { PixoEffects } = await import(pathToFileURL(path.join(sdk, 'web/pixo-effects.ts')).href) as { PixoEffects: typeof Player };
const names = (await readdir(path.join(sdk, 'setups'))).map(file => file.slice(0, -5));
const setups = Object.fromEntries(await Promise.all(names.map(async name => [name, JSON.parse(await readFile(path.join(sdk, 'setups', `${name}.json`), 'utf8')) as Effect] as const)));
const WIDTH = 64;

/** What lies on the screen, in the order it was thrown. */
function watch(cues: string[] = []) {
  const there = new Map<object, number[] | null>();
  const stage: EffectStage = { width: () => WIDTH, add() {
    const piece = { show: (x: number, y: number, turn: number, wide: number, tall: number, alpha: number) => { there.set(piece, [x, y, Math.cos(turn), Math.sin(turn), wide, tall, alpha]); }, remove: () => { there.delete(piece); } };
    there.set(piece, null);
    return piece;
  } };
  return { effects: new PixoEffects(stage, name => setups[name]!, cue => { cues.push(cue.do); }), there, shown: () => [...there.values()].filter(one => one !== null) };
}

describe('the setups', () => {
  it.each(names)('%s plays, and says what to paint for each of its parts', name => {
    const effect = setups[name] as unknown as GameEffect, paint = { ...(setups[name.replace(/-hit$/u, '')]?.paint), ...effect.paint };
    expect(gameEffectFaults(effect)).toEqual([]);
    expect(gameEffectParts(effect).filter(part => part !== GAME_EFFECT_GLOW && !paint[part])).toEqual([]);
    expect(Object.keys(effect.paint ?? {}).filter(part => !gameEffectParts(effect).includes(part))).toEqual([]);
  });
});

describe('the player a web game gets', () => {
  it('plays the same effect again from the same seed, and leaves nothing behind', () => {
    const [one, two] = [watch(), watch()];
    for (const { effects } of [one, two]) effects.play('heavy-hit', 200, 100, { seed: 5 });
    expect(one.shown().length).toBeGreaterThan(10);
    for (let i = 0; i < 200; i++) { one.effects.advance(1 / 60); two.effects.advance(1 / 60); expect(one.shown()).toEqual(two.shown()); }
    expect(one.there.size).toBe(0);
    expect(one.effects.busy).toBe(false);
  });

  it('comes to the same length on a slow and on a fast screen, with every cue once', () => {
    for (const fps of [20, 60, 144]) {
      const cues: string[] = [], { effects } = watch(cues);
      effects.play('explosion', 0, 0, { seed: 3 });
      let time = 0;
      while (effects.busy) { effects.advance(1 / fps); time += 1 / fps; }
      expect(time).toBeGreaterThan(0.8);
      expect(time).toBeLessThan(1.3);
      expect(cues).toEqual(['stop', 'shake']);
    }
  });

  it('flies along until it is stopped, and lets its trail fade', () => {
    const { effects, shown, there } = watch(), run = effects.play('projectile', 0, 0);
    for (let i = 1; i <= 120; i++) { run.move(i * 10, 0, 0); effects.advance(1 / 60); }
    // The bolt is where the game put it, and the trail behind it.
    expect(shown().some(([x]) => x === 1200)).toBe(true);
    expect(shown().length).toBeGreaterThan(12);
    expect(Math.min(...shown().map(([x]) => x!))).toBeGreaterThan(900);
    run.stop();
    effects.advance(1 / 60);
    expect(shown().some(([x]) => x === 1200)).toBe(false);
    expect(there.size).toBeGreaterThan(5);
    for (let i = 0; i < 60; i++) effects.advance(1 / 60);
    expect(there.size).toBe(0);
    expect(effects.busy).toBe(false);
  });

  it('is taken off the screen at once', () => {
    const { effects, there } = watch();
    effects.play('explosion', 0, 0);
    effects.clear();
    expect([there.size, effects.busy]).toEqual([0, false]);
  });
});

/** `PIXO_TEST_GODOT` names a Godot 4 executable. */
describe.runIf(process.env.PIXO_TEST_GODOT)('the Godot player', () => {
  it('puts every piece where the web player puts it', { timeout: 120_000 }, async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pixo-effects-'));
    try {
      await mkdir(path.join(dir, 'effects/art'), { recursive: true });
      const picture = await sharp({ create: { width: WIDTH, height: 32, channels: 4, background: '#fff' } }).png().toBuffer();
      for (const [name, effect] of Object.entries(setups)) {
        await writeFile(path.join(dir, 'effects', `${name}.json`), JSON.stringify(effect));
        for (const part of gameEffectParts(effect as unknown as GameEffect)) await writeFile(path.join(dir, 'effects/art', `${part}.png`), picture);
      }
      await writeFile(path.join(dir, 'effects/pixo_effects.gd'), await readFile(path.join(sdk, 'godot/pixo_effects.gd'), 'utf8'));
      await writeFile(path.join(dir, 'project.godot'), 'config_version=5\n');
      await writeFile(path.join(dir, 'ask.gd'), `extends SceneTree
func _process(_delta: float) -> bool:
	var world := Node2D.new()
	root.add_child(world)
	var fx = load("res://effects/pixo_effects.gd").new()
	world.add_child(fx)
	fx.set_process(false)
	var cues := []
	fx.cue.connect(func(one): cues.append(one.do))
	var said := {}
	for effect in ${JSON.stringify(names)}:
		var frames := []
		var run = fx.play(effect, Vector2(300, 200), 1.5, 0.7, 11)
		for i in 90:
			run.move(Vector2(300 + i * 4, 200), 0.7)
			if i == 60:
				run.stop()
			fx.advance(1.0 / 60)
			var frame := []
			for one in fx._live:
				if one.node.visible:
					var spot: Vector2 = one.node.position + (one.foot.position if one.has("foot") else Vector2.ZERO)
					frame.append([spot.x, spot.y, cos(one.node.rotation), sin(one.node.rotation), one.node.scale.x, one.node.scale.y, one.node.modulate.a])
			frames.append(frame)
		said[effect] = frames
		fx.clear()
	FileAccess.open("res://said.json", FileAccess.WRITE).store_string(JSON.stringify([said, cues]))
	return true
`);
      const { stdout, stderr } = await promisify(execFile)(process.env.PIXO_TEST_GODOT!, ['--headless', '--path', dir, '-s', 'ask.gd'], { env: { ...process.env, APPDATA: path.join(dir, 'user') }, windowsHide: true });
      expect(stdout + stderr).not.toMatch(/SCRIPT ERROR|Parse Error|WARNING/u);
      const [said, told] = JSON.parse(await readFile(path.join(dir, 'said.json'), 'utf8')) as [Record<string, number[][][]>, string[]], cues: string[] = [];
      for (const name of names) {
        const { effects, shown } = watch(cues), run = effects.play(name, 300, 200, { size: 1.5, aim: 0.7, seed: 11 });
        for (let i = 0; i < 90; i++) {
          run.move(300 + i * 4, 200, 0.7);
          if (i === 60) run.stop();
          effects.advance(1 / 60);
          const web = shown(), godot = said[name]![i]!;
          expect(godot.length, `${name} ${i}`).toBe(web.length);
          web.forEach((piece, k) => piece.forEach((value, field) => expect(Math.abs(godot[k]![field]! - value), `${name}, frame ${i}, piece ${k}, field ${field}`).toBeLessThan(field < 2 ? 0.05 : 0.005)));
        }
      }
      expect(told).toEqual(cues);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
