import { readFile, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GameHudApplyResponse, GameHudEvidence, GameHudPresetsResponse, GameHudPreviewResponse, GamePlaytestReport } from '@openpixo/contracts';
import { gameAgentJson, gameAgentReport } from '../../../src/game/agent-report.js';
import { runGameCli } from '../../../src/game/verify-cli.js';
import { PHASER_TS, everything, hudApp, type HudApp } from './hud-app.js';

let app: HudApp, dir: string;
beforeAll(async () => { app = await hudApp(); dir = await app.game('game', PHASER_TS); });
afterAll(() => app.close());

/** Through the same door as `pixo game …`. */
async function run(...args: string[]): Promise<{ text: string; code: number }> {
  let text = '';
  const take = (chunk: unknown) => { text += String(chunk); return true; }, outs = [vi.spyOn(process.stdout, 'write').mockImplementation(take), vi.spyOn(process.stderr, 'write').mockImplementation(take), vi.spyOn(console, 'log').mockImplementation(line => { take(`${line}\n`); })], before = process.exitCode;
  process.exitCode = 0;
  try { await runGameCli(['hud', ...args, '--project', 'game', '--daemon-url', app.base]); return { text, code: Number(process.exitCode) }; } finally { for (const out of outs) out.mockRestore(); process.exitCode = before; }
}
const json = async <T>(...args: string[]) => { const { text, code } = await run(...args, '--json'); return { answer: JSON.parse(text) as T & { error?: { message: string } }, code }; };

describe('pixo game hud', () => {
  it('lists, previews, applies and takes back', async () => {
    expect((await json<GameHudPresetsResponse>('list')).answer.presets.map(one => one.id)).toEqual(['duel', 'crowd', 'trail', 'crisp', 'hearts']);
    expect((await run('list')).text).toMatch(/duel \(damage numbers\): .*None of it is in the game yet\./s);

    const { answer, code } = await json<GameHudPreviewResponse>('preview', '--preset', 'duel', '--preset', 'crowd', '--scenario', 'flurry', '--reduced-motion');
    expect(code, JSON.stringify(answer.error)).toBe(0);
    expect(answer).toMatchObject({ page: 'art/hud/duel-crowd-flurry-calm.html', picture: 'art/hud/duel-crowd-flurry-calm.png', scenario: 'flurry' });
    expect((await readFile(path.join(dir, answer.picture!))).subarray(1, 4).toString()).toBe('PNG');
    expect(await readFile(path.join(dir, answer.page), 'utf8')).toContain('<!doctype html>');
    expect((await run('preview', '--preset', 'duel')).text).toBe('Duel, in the made-up fight "duel". This is not the game.\nLook at art/hud/duel-duel.png. art/hud/duel-duel.html plays it in a browser.\n');

    const dry = await run('apply', '--preset', 'duel', '--dry-run');
    expect(dry.text).toMatch(/^Would add src\/pixo-labels\.ts\n.*Nothing was written\.\nLeft to do:\n {2}1\. /s);
    expect(Object.keys(await everything(dir))).not.toContain('src/pixo-labels.ts');
    expect((await json<GameHudApplyResponse>('apply', '--preset', 'duel')).answer.files.map(one => one.change)).toEqual(['added', 'added']);
    await writeFile(path.join(dir, 'public/hud/damage-numbers.json'), (await readFile(path.join(dir, 'public/hud/damage-numbers.json'), 'utf8')).replace('700', '900'));
    const kept = await run('apply', '--preset', 'crowd');
    expect(kept).toMatchObject({ code: 0, text: expect.stringContaining('Edited in the game, left alone: public/hud/damage-numbers.json') });
    expect((await json<GameHudApplyResponse>('apply', '--preset', 'crowd', '--replace-style')).answer.files[1]!.change).toBe('updated');
    expect((await run('undo')).text).toBe('Took back crowd.\n  Put back as it was: public/hud/damage-numbers.json\n');
    expect(await run('undo')).toEqual({ code: 1, text: 'There is nothing to take back.\n' });
  });

  it('explains wrong calls', async () => {
    expect((await json('apply')).answer.error?.message).toContain('Name one preset with --preset');
    expect((await json('apply', '--preset', 'duel', '--preset', 'crowd')).code).toBe(1);
    expect((await json('undo', '--preset', 'duel')).answer.error?.message).toContain('pixo game hud undo has no option --preset');
    expect((await json('constructor')).answer.error?.message).toContain('Usage:');
    expect(await run('--help')).toMatchObject({ code: 0, text: expect.stringContaining('pixo game hud check [<result.json|->]') });
  });
});

describe('pixo game hud check', () => {
  const watch = { looks: 40, blows: [], clicks: [], presses: [], stiff: [], late: [], numbers: [] }, frame = (atMs: number) => ({ atMs, ref: `f${atMs}`, path: `f${atMs}.png`, width: 10, height: 10 });
  const played = { frames: [frame(0), frame(500)], inputSupported: true, bursts: [], states: [{ atMs: 0, state: { enemyHp: 100 } }, { atMs: 1000, state: { enemyHp: 93 } }], watch: { ...watch, told: { times: 1, fits: 1 } } } as unknown as GamePlaytestReport;
  const check = async (result: unknown, encode: (text: string) => string | Buffer = text => text) => { const file = path.join(app.root, 'result.json'); await writeFile(file, encode(typeof result === 'string' ? result : JSON.stringify(result))); return run('check', file); };
  /** What an agent gets inside a run: without empty lists and the pictures of the overview. */
  const brief = (playtest: object) => gameAgentJson(gameAgentReport({ steps: [], screenshots: [], status: 'passed', playtest: { ...playtest, overview: frame(1) } }));

  it('tells right numbers, wrong ones and ones that nobody saw apart', async () => {
    const right = await check({ playtest: played });
    expect(right).toMatchObject({ code: 0, text: expect.stringMatching(/^HUD check: agrees\n.*Seen: enemyHp went from 100 to 93/s) });
    const wrong = await check({ playtest: { ...played, watch: { ...watch, numbers: [{ field: 'enemyHp', times: 2, wrong: 2, shown: 12, took: 7, atMs: 900 }], told: { times: 2, fits: 0 } } } });
    expect(wrong).toMatchObject({ code: 1, text: expect.stringContaining('HUD check: mismatch') });
    const missed = await check({ playtest: { ...played, states: [], watch } });
    expect(missed).toMatchObject({ code: 0, text: expect.stringMatching(/^HUD check: unobserved, which is no pass\n/) });
    expect(await check({ error: { message: 'The game does not start' } })).toMatchObject({ code: 0, text: expect.stringContaining('There is no playtest to look at.') });
  });

  it('looks at the newest playtest when no file is named, and says when the game changed after it', async () => {
    expect(await run('check')).toMatchObject({ code: 0, text: expect.stringMatching(/^HUD check: unobserved, which is no pass\n.*There is no playtest to look at\./s) });
    await app.played('game', { ...played, watch: { ...watch, numbers: [{ field: 'enemyHp', times: 2, wrong: 2, shown: 12, took: 7, atMs: 900 }], told: { times: 2, fits: 0 } } } as never);
    const wrong = await run('check');
    expect(wrong).toMatchObject({ code: 1, text: expect.stringContaining('HUD check: mismatch') });
    expect(wrong.text).not.toContain('has changed since');
    const later = new Date(Date.now() + 60_000);
    await utimes(path.join(dir, 'src/main.ts'), later, later);
    expect((await run('check')).text).toMatch(/^HUD check: mismatch\nThe game has changed since this playtest\./);
    expect((await json<GameHudPresetsResponse>('list')).answer.playtest).toMatchObject({ changedSince: true, evidence: { outcome: 'mismatch', observed: [{ kind: 'health', from: 100, to: 93 }] } });
  });

  it('knows from the settings that the numbers mean something else', async () => {
    const other = await app.game('raw', { ...PHASER_TS, 'src/main.ts': "import { phaserLabels } from './pixo-labels';\n" }), style = path.join(other, 'public/hud/damage-numbers.json');
    await app.apply('raw', { preset: 'duel' });
    await app.played('raw', { ...played, watch: { ...watch, numbers: [{ field: 'enemyHp', times: 2, wrong: 2, shown: 12, took: 7, atMs: 900 }], told: { times: 2, fits: 0 } } } as never);
    expect((await app.list('raw')).body.playtest?.evidence.outcome).toBe('mismatch');
    await writeFile(style, (await readFile(style, 'utf8')).replace('"hp-lost"', '"raw"'));
    expect((await app.list('raw')).body.playtest?.evidence).toMatchObject({ outcome: 'unobserved', suspected: [], missing: expect.arrayContaining(['other-amount']) });
  });

  it('reads the short report of a run and what PowerShell writes', async () => {
    const short = await check(brief(played), text => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
    expect(short).toMatchObject({ code: 0, text: expect.stringContaining('HUD check: agrees') });
    expect(short.text).not.toContain('no pictures');
    expect((await check(brief({ ...played, states: [], watch: { ...watch, course: { ms: 1000, presses: [], holds: [], phases: [], numbers: [] } } }))).text).toContain('unobserved');
    const evidence = await json<GameHudEvidence>('check', path.join(app.root, 'result.json'));
    expect(evidence.answer.outcome).toBe('unobserved');
    expect(await check('not json')).toMatchObject({ code: 1, text: expect.stringContaining('is no JSON. Give what "pixo game playtest --json" printed.') });
  });
});
