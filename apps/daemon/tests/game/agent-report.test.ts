import { afterEach, describe, expect, it, vi } from 'vitest';
import { gameAgentJson, gameAgentReport, gameReportJson } from '../../src/game/agent-report.js';

const shot = (ref: string, more = {}) => ({ ref, width: 1280, height: 720, path: `C:\\data\\${ref}.jpg`, ...more });
const result = {
  notes: ['Sound: the music stops for 4 s'], status: 'passed', missingTools: [],
  steps: [{ name: 'run', argv: ['pnpm', 'run', 'dev'], exitCode: 0, durationMs: 9101, logRef: 'log', timedOut: false }],
  screenshots: [shot('a'), shot('b')],
  playtest: {
    completed: true, inputSupported: true, durationMs: 10_000, fps: null, pageErrors: ['TypeError: x'],
    frames: [shot('a', { atMs: 0 }), shot('b', { atMs: 1600, label: 'win' })], overview: shot('o'),
    console: [{ level: 'warning', text: '%cElectron Security Warning (Insecure …', atMs: 0 }, { level: 'debug', text: '[vite] connecting...', atMs: 0 },
      { level: 'log', text: '%c %c %c Phaser v3.90.0 (WebGL | Web Audio)', atMs: 0 }, { level: 'error', text: 'Texture "cat" is missing', atMs: 40 }],
    states: Array.from({ length: 12 }, (_, index) => ({ atMs: index * 500, state: { phase: 'play', score: index, targets: ['book', 'tin', 'yarn'], near: null } })),
    watch: { looks: 300, touches: [] },
  },
};

describe('what an agent reads of a playtest', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('says each picture once, by the path to open', () => {
    const { playtest, screenshots } = gameAgentReport(result) as { playtest: any; screenshots?: unknown };
    expect(screenshots).toBeUndefined();
    expect(playtest.overview).toEqual({ path: 'C:\\data\\o.jpg' });
    // Every frame is in the overview. The one the script asked for by name keeps its own line.
    expect(playtest.frames).toEqual([{ path: 'C:\\data\\b.jpg', atMs: 1600, label: 'win' }]);
  });

  it('keeps every frame and screenshot that is shown nowhere else', () => {
    const { overview: _overview, ...played } = result.playtest;
    expect((gameAgentReport({ ...result, playtest: played }) as any).playtest.frames).toHaveLength(2);
    const { playtest: _playtest, ...verified } = result;
    expect(gameAgentReport(verified).screenshots).toEqual([{ path: 'C:\\data\\a.jpg' }, { path: 'C:\\data\\b.jpg' }]);
  });

  it('keeps what is wrong and drops what the tools say on every start', () => {
    const { playtest, notes } = gameAgentReport(result) as { playtest: any; notes: string[] };
    expect(notes).toEqual(result.notes);
    expect(playtest.pageErrors).toEqual(['TypeError: x']);
    expect(playtest.console).toEqual([{ level: 'error', text: 'Texture "cat" is missing', atMs: 40 }]);
    expect(playtest.fps).toBeNull();
  });

  it('is JSON with the notes and the pictures before the long lists, one entry a line', () => {
    const text = gameAgentJson(gameAgentReport(result));
    expect(JSON.parse(text)).toEqual(gameAgentReport(result));
    const at = (key: string) => text.indexOf(`"${key}":`);
    expect(at('notes')).toBeLessThan(at('overview'));
    expect(at('overview')).toBeLessThan(at('pageErrors'));
    expect(at('pageErrors')).toBeLessThan(at('states'));
    expect(text.split('\n').filter(line => line.includes('"score"'))).toHaveLength(12);
    expect(text.length).toBeLessThan(JSON.stringify(result, null, 2).length / 2);
  });

  it('is printed only inside a run', () => {
    vi.stubEnv('PIXO_TOOL_TOKEN', '');
    expect(gameReportJson(result)).toBe(`${JSON.stringify(result, null, 2)}\n`);
    vi.stubEnv('PIXO_TOOL_TOKEN', 'pixott_x');
    expect(gameReportJson(result)).toBe(`${gameAgentJson(gameAgentReport(result))}\n`);
  });
});
