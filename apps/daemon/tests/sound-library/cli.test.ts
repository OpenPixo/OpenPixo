import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runSoundCli } from '../../src/sound-library/cli.js';

vi.mock('../../src/daemon-url.js', () => ({ resolveDaemonUrl: async () => 'http://127.0.0.1:7456' }));
const originalExitCode = process.exitCode;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); process.exitCode = originalExitCode; });

const searchResult = {
  signedIn: true, notice: null, message: null, total: 1, syncedAt: '2026-12-17T10:00:00.000Z', vocabulary: null,
  items: [{ id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', titleZh: '轻触', style: 'clean', category: 'ui', group: 'click',
    feel: ['soft', 'light'], seconds: 0.5, loop: false, url: 'https://openpixo.example/assets/sfx/ui-soft-tap.mp3' }],
};

it('turns search words and filters into the search endpoint\'s query', async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(searchResult));
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['search', 'soft', 'tap', '--kind', 'sfx', '--category', 'ui', '--group', 'click', '--feel', 'soft',
    '--style', 'clean', '--max-seconds', '1', '--min-seconds', '0.1', '--loop', '--limit', '5', '--json']);
  const url = new URL(request.mock.calls[0]![0]);
  expect(url.pathname).toBe('/api/sound-library');
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'soft tap', kind: 'sfx', category: 'ui', group: 'click', feel: 'soft',
    style: 'clean', maxSeconds: '1', minSeconds: '0.1', loop: 'true', limit: '5' });
  expect(JSON.parse(output.mock.calls[0]![0] as string)).toEqual(searchResult);
});

it('takes --mood and --genre for music', async () => {
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ...searchResult, items: [] }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['search', '--kind', 'music', '--mood', 'calm', '--genre', 'lofi']);
  expect(Object.fromEntries(new URL(request.mock.calls[0]![0]).searchParams)).toEqual({ kind: 'music', feel: 'calm', genre: 'lofi' });
});

it('prints one line per match with what an agent needs to choose', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(searchResult)));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['search', 'tap']);
  const text = output.mock.calls.map(call => String(call[0])).join('\n');
  expect(text).toContain('ui-soft-tap\tsfx\tSoft Tap\tui/click\tclean\tsoft,light\t0.5s');
  expect(text).toContain('1 of 1');
});

it('says how to sign in when signed out, without failing', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...searchResult, signedIn: false, notice: 'signed-out', total: 0, items: [],
    message: 'Sign in to OpenPixo to use the free sound library.' })));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['search', 'rain']);
  expect(output.mock.calls.map(call => String(call[0])).join('\n')).toContain('Sign in to OpenPixo to use the free sound library.');
  expect(process.exitCode).toBe(originalExitCode);
});

it('adds ids to the project from --project or PIXO_PROJECT_ID, with an optional folder', async () => {
  vi.stubEnv('PIXO_PROJECT_ID', 'env-game');
  vi.stubEnv('PIXO_TOOL_TOKEN', 'agent-token');
  const added = { projectId: 'env-game', signedIn: true, notice: null, message: null, termsNote: 'note', failed: [],
    added: [{ id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', path: 'public/assets/audio/sfx/ui-soft-tap.mp3',
      record: 'public/assets/audio/sfx/sound-library.json', alreadyPresent: false, seconds: 0.5, loop: false }] };
  const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(added));
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['add', 'ui-soft-tap', 'ambience-rain-on-roof', '--folder', 'src/sounds']);
  const [url, init] = request.mock.calls[0]! as unknown as [string, RequestInit];
  expect(url).toBe('http://127.0.0.1:7456/api/sound-library/add');
  expect(init.method).toBe('POST');
  expect((init.headers as Record<string, string>).authorization).toBe('Bearer agent-token');
  expect(JSON.parse(init.body as string)).toEqual({ projectId: 'env-game', ids: ['ui-soft-tap', 'ambience-rain-on-roof'], folder: 'src/sounds' });
  expect(output.mock.calls.map(call => String(call[0])).join('\n')).toContain('Added ui-soft-tap → public/assets/audio/sfx/ui-soft-tap.mp3');
  await runSoundCli(['add', 'ui-soft-tap', '--project', 'flag-game', '--json']);
  expect(JSON.parse(request.mock.calls[1]![1]!.body as string)).toEqual({ projectId: 'flag-game', ids: ['ui-soft-tap'] });
});

it('needs a project to add to', async () => {
  vi.stubEnv('PIXO_PROJECT_ID', '');
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await runSoundCli(['add', 'ui-soft-tap']);
  expect(request).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});

it('says which sounds did not arrive and how to ask for only those', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ projectId: 'game', signedIn: true, notice: null, message: null, termsNote: 'note',
    added: [{ id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', path: 'audio/ui-soft-tap.mp3', record: 'audio/sound-library.json', alreadyPresent: false, seconds: 0.5, loop: false }],
    failed: [{ id: 'ambience-rain-on-roof', title: 'Rain on a Roof', message: 'the library did not answer.' }] })));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['add', 'ui-soft-tap', 'ambience-rain-on-roof', '--project', 'game', '--folder', 'audio']);
  const text = output.mock.calls.map(call => String(call[0])).join('\n');
  expect(text).toContain('Added ui-soft-tap → audio/ui-soft-tap.mp3');
  expect(text).toContain('Did not arrive: ambience-rain-on-roof (the library did not answer.)');
  expect(text).toContain('pixo sound add ambience-rain-on-roof --project game --folder audio');
  // Something is still missing, so a script must not take this for done.
  expect(process.exitCode).toBe(1);
});

it('reports a daemon error and fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: 'NOT_FOUND', message: 'No sound with the id ui-x in the library.' } }, { status: 404 })));
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  await runSoundCli(['add', 'ui-x', '--project', 'game']);
  expect(errors).toHaveBeenCalledWith('No sound with the id ui-x in the library.');
  expect(process.exitCode).toBe(1);
});

it('writes the beats of a track beside it, with the tempo its record gives', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'pixo-beats-'));
  try {
    // A click at 90 beats per minute. Without the record's tempo it could as well be 180.
    const rate = 22_050, samples = Buffer.alloc(rate * 30 * 2);
    for (let at = 0.5; at < 29; at += 60 / 90) for (let i = 0; i < 1500; i++) samples.writeInt16LE(Math.round(20_000 * Math.exp(-i / 300) * Math.sin(i * 0.1)), (Math.round(at * rate) + i) * 2);
    const head = Buffer.alloc(44);
    head.write('RIFF', 0); head.writeUInt32LE(36 + samples.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
    head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(samples.length, 40);
    await writeFile(path.join(folder, 'cozy-walk.wav'), Buffer.concat([head, samples]));
    await writeFile(path.join(folder, 'sound-library.json'), JSON.stringify({ files: [{ id: 'cozy-walk', bpm: 90 }] }));
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runSoundCli(['beats', path.join(folder, 'cozy-walk.wav'), '--json']);
    const [answer] = JSON.parse(output.mock.calls[0]![0] as string).tracks;
    expect(answer.bpm).toBeCloseTo(90, 0);
    expect(answer.note).toBeUndefined();
    const { beats } = JSON.parse(await readFile(path.join(folder, 'cozy-walk.beats.json'), 'utf8')) as { beats: number[] };
    expect(beats).toHaveLength(answer.beats);
    expect(Math.abs(beats[0]! - 0.5)).toBeLessThan(0.015);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

it('says which file is missing', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runSoundCli(['beats', 'no-such-track.ogg', '--json']);
  expect(JSON.parse(output.mock.calls[0]![0] as string).error.message).toBe('There is no file no-such-track.ogg.');
  expect(process.exitCode).toBe(1);
});
