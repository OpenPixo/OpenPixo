import { open } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PRODUCT_CLI_NAME, gameHudEvidence, gameHudEvidenceLines, type GameHudApplyRequest, type GameHudApplyResponse, type GameHudEvidence, type GameHudFileChange, type GameHudInstalled, type GameHudPresetsResponse, type GameHudPreviewRequest, type GameHudPreviewResponse,
  type GameHudUndoResponse, type GameVerifyContext, type GameVerifyResult } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';
import { decodeAgentTextBytes } from '../../text-file-decoding.js';
import { gamePath, writeWhole } from '../sdk-file.js';

const CLI = PRODUCT_CLI_NAME, WORK_DIR = 'art/hud', MOST_BYTES = 64 * 1024 * 1024;
export const GAME_HUD_USAGE = `${CLI} game hud list [--project <id>] [--json]
       ${CLI} game hud preview --preset <preset|current> [--preset <another>] [--scenario <name>] [--reduced-motion]
       ${CLI} game hud apply --preset <preset> [--dry-run] [--replace-style]
       ${CLI} game hud undo
       ${CLI} game hud check [<result.json|->]
  Ready-made treatments for damage numbers and health, for Phaser and partly for Godot games. Other engines keep the written guides.
    list shows the presets that this game can take, what each is good at and when it fails, the fights to look at them in, and what is in the game already.
    preview plays up to three of them in the same small made-up fight and writes ${WORK_DIR}/<names>.png with its moments and an .html page that plays it. current stands for the settings in the game. It is never the game itself.
    apply puts the code that draws into the game, and the settings into hud/ (public/hud/ in a web game with a build step), and says how to connect them. Doing it again changes nothing.
      Files that somebody edited stay. --replace-style takes the settings of the preset all the same, never the code. --dry-run only shows what would change.
    undo takes back what the last apply wrote, except files that were changed since.
    check says what the newest playtest of the game showed of the numbers and the health, what looks wrong and what nobody saw. It can also read what "${CLI} game playtest --json" printed, or its --report file.
  check exits with 1 when the numbers do not say what was lost. Numbers that nobody saw exit with 0 and are no pass. Everything else exits with 1 when it fails.`;

export async function runGameHudCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_HUD_USAGE); return; }
    const { values, positionals: [action, file, ...more] } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      preset: { type: 'string', multiple: true }, scenario: { type: 'string' }, 'reduced-motion': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'replace-style': { type: 'boolean' },
      project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    const takes: Record<string, readonly string[]> = { list: [], preview: ['preset', 'scenario', 'reduced-motion'], apply: ['preset', 'dry-run', 'replace-style'], undo: [], check: [] }, may = Object.hasOwn(takes, action ?? '') ? takes[action!]! : null;
    const stray = Object.keys(values).find(name => !['project', 'json', 'daemon-url'].includes(name) && !may?.includes(name)), presets = values.preset ?? [];
    if (!may || more.length || (action !== 'check' && file !== undefined)) throw new Error(`Usage: ${GAME_HUD_USAGE}`);
    if (stray) throw new Error(`${CLI} game hud ${action} has no option --${stray}. See ${CLI} game hud --help.`);
    if (may.includes('preset') && !(action === 'apply' ? presets.length === 1 : presets.length)) throw new Error(`Name ${action === 'apply' ? 'one preset' : 'the presets to look at'} with --preset. ${CLI} game hud list shows them.`);
    const print = (value: unknown, lines: () => string[]) => { if (json) process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); else console.log(lines().join('\n')); };

    const tellCheck = (evidence: GameHudEvidence, changedSince = false) => {
      print({ ...evidence, ...(changedSince ? { changedSince } : {}) }, () => [`HUD check: ${evidence.outcome}${evidence.outcome === 'unobserved' ? ', which is no pass' : ''}`, ...(changedSince ? ['The game has changed since this playtest. Play it again to learn how it stands now.'] : []), ...gameHudEvidenceLines(evidence)]);
      if (evidence.outcome === 'mismatch') process.exitCode = 1;
    };
    if (action === 'check' && file !== undefined) { tellCheck(gameHudEvidence((await readResult(file) as Partial<GameVerifyResult> | null)?.playtest)); return; }

    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required. Usage: ${GAME_HUD_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, ''), token = process.env.PIXO_TOOL_TOKEN;
    const ask = async <T>(url: string, body?: unknown): Promise<T> => {
      const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/game/${url}`, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      const data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? `The request failed (${response.status})`);
      return data;
    };

    if (action === 'list') { const all = await ask<GameHudPresetsResponse>('hud/presets'); print(all, () => tellPresets(all)); }
    if (action === 'check') { const { playtest } = await ask<GameHudPresetsResponse>('hud/presets'); tellCheck(playtest?.evidence ?? gameHudEvidence(null), playtest?.changedSince); }
    if (action === 'undo') { const done = await ask<GameHudUndoResponse>('hud/undo', {}); print(done, () => tellUndo(done)); }
    if (action === 'apply') {
      const done = await ask<GameHudApplyResponse>('hud/apply', { preset: presets[0]!, ...(values['dry-run'] ? { dryRun: true } : {}), ...(values['replace-style'] ? { replaceStyle: true } : {}) } satisfies GameHudApplyRequest);
      print(done, () => tellApply(done));
    }
    if (action === 'preview') {
      const { page, picture, ...shown } = await ask<GameHudPreviewResponse>('hud/preview', { presets, picture: true, ...(values.scenario === undefined ? {} : { scenario: values.scenario }), ...(values['reduced-motion'] ? { reducedMotion: true } : {}) } satisfies GameHudPreviewRequest);
      const { projectDir } = await ask<GameVerifyContext>('verify/context'), name = path.posix.join(WORK_DIR, [...presets, shown.scenario, ...(values['reduced-motion'] ? ['calm'] : [])].join('-'));
      // The command writes these itself, so they stay in the agent's sandbox.
      const saved = { page: `${name}.html`, picture: `${name}.png` };
      await writeWhole(await gamePath(projectDir, saved.page), page);
      await writeWhole(await gamePath(projectDir, saved.picture), Buffer.from(picture!, 'base64'));
      print({ ...shown, ...saved }, () => [`${shown.sides.map(side => side.name.en).join(' beside ')}, in the made-up fight "${shown.scenario}". This is not the game.`, `Look at ${saved.picture}. ${saved.page} plays it in a browser.`]);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

async function readResult(file: string): Promise<unknown> {
  const source = file === '-' ? process.stdin : (await open(file, 'r')).createReadStream(), chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    chunks.push(Buffer.from(chunk));
    if ((size += chunks.at(-1)!.length) > MOST_BYTES) throw new Error('This file is too large for the result of a playtest.');
  }
  try { return JSON.parse(decodeAgentTextBytes(Buffer.concat(chunks))); } catch { throw new Error(`${file === '-' ? 'The input' : file} is no JSON. Give what "${CLI} game playtest --json" printed.`); }
}

const PARTS = { 'damage-numbers': 'damage numbers', 'health-bar': 'a health bar', hearts: 'hearts' } as const;
const STATES = { missing: 'missing', current: 'as OpenPixo wrote it', outdated: 'from an older version', edited: 'edited in the game' } as const;
const tellInstalled = ({ part, preset, style, code, faults, used }: GameHudInstalled): string[] => [
  `  ${PARTS[part]}${preset ? ` (${preset})` : ''}: ${style.file} ${STATES[style.state]}, ${code.file} ${STATES[code.state]}. ${used ? 'The code of the game mentions it.' : 'No code of the game mentions it, so it shows nothing yet.'}`, ...faults.map(fault => `    - ${fault}`),
];
function tellPresets({ presets, scenarios, installed, undo }: GameHudPresetsResponse): string[] {
  if (!presets.length) return [`There are no ready-made HUD treatments for this engine. The guides of the game-ui-hud skill show how to write them.`];
  return [
    ...presets.flatMap(({ id, part, intent, tradeoff, warning }) => [`${id} (${PARTS[part]}): ${intent.en}`, `  ${tradeoff.en} ${warning.en}`]),
    `Fights to look at them in: ${scenarios.map(one => `${one.id} (${one.name.en})`).join(', ')}`,
    ...(installed.length ? ['In the game:', ...installed.flatMap(tellInstalled)] : ['None of it is in the game yet.']), ...(undo ? [`${CLI} game hud undo takes back ${undo.files.join(', ')} (${undo.preset}).`] : []),
  ];
}
const CHANGES: Record<GameHudFileChange['change'], [done: string, would: string]> = { added: ['Added', 'Would add'], updated: ['Updated', 'Would update'], unchanged: ['Already there:', 'Already there:'], kept: ['Edited in the game, left alone:', 'Edited in the game, would be left alone:'] };
function tellApply({ files, steps, example, dryRun, undo }: GameHudApplyResponse): string[] {
  return [
    ...files.flatMap(({ file, change, diff }) => [`${CHANGES[change][dryRun ? 1 : 0]} ${file}`, ...(diff ? diff.split('\n').map(line => `  ${line}`) : [])]), ...(dryRun ? ['Nothing was written.'] : []),
    'Left to do:', ...steps.map((step, i) => `  ${i + 1}. ${step}`), 'Example:', ...example.trimEnd().split('\n').map(line => line && `  ${line}`), ...(undo && !dryRun ? [`${CLI} game hud undo takes back ${undo.files.join(', ')}.`] : []),
  ];
}
function tellUndo({ preset, files }: GameHudUndoResponse): string[] {
  const told = { removed: 'Removed', restored: 'Put back as it was:', kept: 'Changed since, left alone:' };
  return [`Took back ${preset}.`, ...files.map(({ file, change }) => `  ${told[change]} ${file}`), ...(files.some(({ file, change }) => change === 'removed' && !file.endsWith('.json')) ? ['Take out what the code of the game still says about it.'] : [])];
}
