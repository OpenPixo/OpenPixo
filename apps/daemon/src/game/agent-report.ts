import type { GamePlaytestReport, GameVerifyResult, GameVerifyScreenshot } from '@openpixo/contracts';

/**
 * What `game verify` and `game playtest` print with `--json` inside a run. The reader is an agent, and what it reads stays in its
 * conversation. In three games built on 2026-12-30 the full JSON was 1.9 million characters: a sixth of it was the list of pictures
 * a second time and a quarter was indentation, while the words about what a player sees were 3%. Antigravity cuts the middle out of
 * anything over 10,000 characters, and those words were in it. The keys stay what they are, only what nobody reads is left out.
 * `--report <file>` and commands outside a run keep everything.
 */
export function gameAgentReport<Result extends object>(result: Result): Record<string, unknown> {
  // The notes say what the enlarged game lost, with its picture, and what is still open.
  const { steps, screenshots, playtest, enlarged: _enlarged, open: _open, ...rest } = result as Partial<GameVerifyResult> & { playtest?: GamePlaytestReport };
  const listed = new Set(playtest?.frames?.map(frame => frame.ref));
  return brief({
    ...rest,
    ...(playtest ? { playtest: briefPlaytest(playtest) } : {}),
    ...(screenshots?.some(shot => !listed.has(shot.ref)) ? { screenshots } : {}),
    ...(steps ? { steps: steps.map(({ argv: _argv, ...step }) => step) } : {}),
  }) as Record<string, unknown>;
}

/** The pictures to open and what went wrong come first, the long lists last. */
function briefPlaytest(playtest: GamePlaytestReport): Record<string, unknown> {
  const { overview, bursts, comparisons, walk, moments, pageErrors, console: messages, assertions, frames, snapshots, states, ...rest } = playtest as GamePlaytestReport & { states?: unknown };
  // The overview shows every frame. Only the ones the script named are worth a line of their own.
  const named = overview ? frames?.filter(frame => frame.label) : frames;
  return { ...rest, overview, bursts, comparisons, walk, moments, assertions, pageErrors,
    console: messages?.filter(message => !NOISE.test(message.text)), frames: named, snapshots, states };
}

/** Said by the engine or the tool on every start, about nothing in the game. */
const NOISE = /Electron Security Warning|^\[vite\] connect(?:ing|ed)|^(?:%c ?)*Phaser v\d/;

/** Without empty lists, and pictures as the path to open. */
function brief(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(brief);
  if (!value || typeof value !== 'object') return value;
  const picture = 'path' in value && 'ref' in value;
  return Object.fromEntries(Object.entries(value).filter(([key, item]) => item !== undefined
    && !(picture && PICTURE_KEYS.has(key)) && !(typeof item === 'object' && item !== null && !Object.keys(item).length)).map(([key, item]) => [key, brief(item)]));
}
const PICTURE_KEYS = new Set<string>(['ref', 'width', 'height'] satisfies Array<keyof GameVerifyScreenshot>);

/** JSON with a line for each entry of a list, not for each number in it. */
export function gameAgentJson(value: unknown, indent = 0): string {
  const line = JSON.stringify(value);
  if (!value || typeof value !== 'object' || line.length + indent <= 160) return line;
  const pad = ' '.repeat(indent + 1), end = `\n${' '.repeat(indent)}`;
  if (Array.isArray(value)) return `[\n${value.map(item => pad + (nested(item) ? gameAgentJson(item, indent + 1) : JSON.stringify(item))).join(',\n')}${end}]`;
  return `{\n${Object.entries(value).map(([key, item]) => `${pad}${JSON.stringify(key)}: ${gameAgentJson(item, indent + 1)}`).join(',\n')}${end}}`;
}

/** An entry that holds a list of entries itself, such as a comparison with what was measured there. */
const nested = (value: unknown) => Boolean(value) && typeof value === 'object'
  && Object.values(value as object).some(item => Array.isArray(item) && item.some(entry => entry && typeof entry === 'object'));

/** What `--json` prints: the brief form for an agent inside a run, everything otherwise. */
export function gameReportJson(result: object): string {
  return `${process.env.PIXO_TOOL_TOKEN ? gameAgentJson(gameAgentReport(result)) : JSON.stringify(result, null, 2)}\n`;
}
