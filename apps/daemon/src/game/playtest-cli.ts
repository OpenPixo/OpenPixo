import { open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { PRODUCT_CLI_NAME, GAME_ASSERTION_GENRES, GAME_BLIND_PLAYERS, GAME_BURST, GAME_PLAYTEST_LIMITS, GAME_PLAYTEST_PRESET_IDS, GAME_PLAYTEST_PRESETS, GAME_RELOAD, gameDrawingFaultText, gameFreezeText, gameOpenFaultLines, gameReloadLines, gamePlaytestPreset,
  gamePlaytestPresetInfo, gameStarterPlaytest, gameViewportText, gameLookLines, gameWalkLines, gameWalkShortLines, gameWatchLines, GAME_WALK_LIMITS, isGamePlaytestPresetId, isGamePlaytestSeed, parseGamePlaytestRequest, parseGameViewportText,
  randomGamePlaytestSeed, type GamePlaytestReport, type GameViewport, type GameVerifyContext, type GamePlaytestResult, type GameWebCaptureResult } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { decodeAgentTextBytes } from '../text-file-decoding.js';
import { gameToolResolver } from './verify.js';
import { playtestGame } from './playtest.js';
import { frozenGameDir } from './frozen-copy.js';
import { gameMomentNotes } from './moments-cli.js';
import { gameReportJson } from './agent-report.js';
import { gameReportPathFromArgs, withPlayerNotes, writeGameErrorReport, writeGameReport } from './cli-report.js';

const starterGenres = GAME_ASSERTION_GENRES.filter(genre => gameStarterPlaytest(genre)).join(', ');
export const GAME_PLAYTEST_USAGE = PRODUCT_CLI_NAME + ' game playtest [--project <id>] [--starter-inputs <genre> | --script <file|-> [--assert-genre <genre> | --assertions-file <file|->] | --preset <'
  + GAME_PLAYTEST_PRESET_IDS.join('|') + '> [--seed <0..4294967295>]] [--duration <seconds: 0.1..30, up to 3600 with --fast>] [--fast [--player <project file|' + Object.keys(GAME_BLIND_PLAYERS).join('|') + '>]] [--walk [--health <state field>]] [--viewport <WIDTHxHEIGHT, default 1280x720>] [--query <name=value&…>] [--keep-saves] [--frozen <id>] [--json] [--report <file>]\n'
  + PRODUCT_CLI_NAME + ' game playtest --list-presets [--json]\n'
  + '    --starter-inputs runs the default Phaser controls and gameplay checks for ' + starterGenres + '.\n'
  + '    Use named capture steps in --script for gameplay checks. {"capture":"bag","compare":"concept/screen-bag.png"} also puts that moment beside a picture of the project. Supported genres include ' + GAME_ASSERTION_GENRES.join(', ') + '.\n'
  + '    {"burst":"swing"} films the next 1.2 seconds close up while the script goes on: ' + GAME_BURST.pictures + ' pictures in one image, cut to where most moves. Add "seconds" (up to ' + GAME_BURST.maxSeconds + '), "around":[x,y] and "zoom" (1 is the whole window, 2 half of it) to choose the time and the place. Up to ' + GAME_BURST.perPlaytest + ' in a playtest.\n'
  + '    Give a capture or a burst "moment":"The parade", the plan\'s name for what it shows, and OpenPixo keeps that picture for the moment. `game moments` lists every place and story moment of the plan with its picture, or "not seen yet".\n'
  + '    {"reload":true} closes a web game and opens it again as the same player: what it saved stays, everything else is gone. The report names what the state still held afterwards and what began anew. A check compares two captures across it, for example {"step":"after","path":"coins","op":"same","from":"before"}. A --player answers reload: true, once. Up to ' + GAME_RELOAD.perPlaytest + ' in a playtest. A Godot game continues in a second playtest with --keep-saves.\n'
  + '    --assertions-file accepts a JSON array such as [{"step":"harvest","path":"harvested","op":"gt","value":0}].\n'
  + '    --fast plays a web or Godot game on its own clock as fast as this PC can draw, so a whole round takes seconds. --duration is then game time.\n'
  + '    --player names a .js or .ts file in the project whose default export plays after the script: (state, ms, seen) => ({ hold: ["D"], press: "Enter", click: [x, y], done: false }).\n'
  + '    seen is what a player sees now: click: seen.spot("courier") clicks the painted courier, or null when it is not there or hidden. seen.find("courier") lists all of them, and seen.things everything on the screen, the topmost first: { name, box: [x, y, width, height], text, press }. A player that aims by the state alone finds a way no person would.\n'
  + '    It may also answer burst: "crowd" (with seconds, around, zoom and moment) when the state shows a moment worth seeing. The first answer with a name films it, later ones with the same name do nothing.\n'
  + '    For a Godot game it is a .gd file with func play(state: Dictionary, ms: int, seen: RefCounted) -> Dictionary, and the same fields. seen may be left out. "button": "right" beside click presses the right button.\n'
  + '    Players that see nothing come with it: ' + Object.entries(GAME_BLIND_PLAYERS).map(([name, does]) => name + ' ' + does).join(', ') + '. They get through titles and choices by themselves. A round that one of them wins, or in which it lives as long as a player who tries, asks nothing of a player.\n'
  + '    A fast round that somebody plays is also watched from outside, and "Seen from outside" says where it looked different from what counted: things that went through one another, blows and clicks without an answer, wrong numbers, figures that stand still while they act, and what a player could not see the hero behind. "Sound:" says what a player hears: how often each file played, what happened without a sound, what covers the music, repeats, crackling and silence. Nothing is played aloud. It reports and never fails the check.\n'
  + '    It also names what a player sees at first sight in the pictures: a background that repeats with a hard line, a picture that ends in a straight cut, art that is loaded and never shown, and a burst in which nothing changes.\n'
  + '    --walk sends the hero everywhere with the real keys and draws onto the game\'s own picture where its feet went, what stopped them and where it was lost. So you see what is solid, and what only looks it. It names the pictures its feet went through and those that touched it, with the health that cost, and what a player cannot see the hero behind. A walk that saw only a small part of the place fails and says where it got no further: bring the hero past that spot with --script.\n'
  + '    For Phaser and 2D Godot games with a hero on WASD or the arrow keys. It starts after the script, on the clock of --fast, for ' + GAME_WALK_LIMITS.durationMs / 1000 + ' s of game time unless --duration says otherwise. A --player then only answers menus.\n'
  + '    --health names the state field with the hero\'s health for --walk, such as player.oxygen, when its name does not say so.\n'
  + '    --query opens a web game with these URL parameters, for example --query layout=example, instead of a switch built into the game.\n'
  + '    --keep-saves continues a Godot game with what the replay before it saved. Without it every replay starts as a new player, with no saves and no changed settings.\n'
  + '    --frozen plays a copy made with `game freeze` instead of the game\'s own folder. A --player file is then read from that copy.';

/** Expand --preset/--seed through the same pure preset functions the UI uses. A seeded preset without
 * --seed draws a fresh seed; the report records it so the run can be replayed with --seed. */
export function gamePlaytestPresetRequest(preset: string, seed: string | undefined, viewport?: GameViewport): ReturnType<typeof gamePlaytestPreset> {
  if (!isGamePlaytestPresetId(preset)) throw new Error('Unknown playtest preset "' + preset + '". Choose one of: ' + GAME_PLAYTEST_PRESET_IDS.join(', '));
  const info = gamePlaytestPresetInfo(preset);
  if (!info.seeded) {
    if (seed !== undefined) throw new Error('Preset "' + preset + '" is not random; --seed applies only to: '
      + GAME_PLAYTEST_PRESETS.filter(item => item.seeded).map(item => item.id).join(', '));
    return gamePlaytestPreset(preset, viewport ? { viewport } : {});
  }
  if (seed !== undefined && (!/^\d{1,10}$/.test(seed) || !isGamePlaytestSeed(Number(seed)))) throw new Error('--seed must be a whole number from 0 to 4294967295');
  return gamePlaytestPreset(preset, { seed: seed === undefined ? randomGamePlaytestSeed() : Number(seed), ...(viewport ? { viewport } : {}) });
}

function printGamePlaytestPresets(json: boolean): void {
  if (json) { process.stdout.write(JSON.stringify({ presets: GAME_PLAYTEST_PRESETS }, null, 2) + '\n'); return; }
  for (const preset of GAME_PLAYTEST_PRESETS) {
    console.log(preset.id.padEnd(10) + ' ' + (preset.input + ', ' + preset.durationMs / 1000 + ' s' + (preset.seeded ? ', seeded' : '')).padEnd(24) + ' ' + preset.summary);
  }
}

function gamePlaytestReplayHint(report: GamePlaytestReport): string | null {
  if (!report.preset) return null;
  return 'Preset: ' + report.preset + (report.seed !== undefined ? ' (seed ' + report.seed + ')\nReplay: ' + PRODUCT_CLI_NAME
    + ' game playtest --preset ' + report.preset + ' --seed ' + report.seed
    + (report.viewport ? ' --viewport ' + gameViewportText(report.viewport) : '')
    + (report.query ? ' --query "' + report.query + '"' : '')
    + (report.fast ? ' --fast --duration ' + Math.round(report.durationMs / 1000) + (report.player ? ' --player ' + report.player : '') : '') : '');
}
/** A script written from PowerShell carries a byte order mark; see `decodeAgentTextBytes`. */
export async function readGamePlaytestScript(file: string, kind: 'script' | 'assertions' = 'script'): Promise<unknown> {
  const limit = kind === 'script' ? GAME_PLAYTEST_LIMITS.scriptBytes : 512 * 1024;
  const tooLarge = () => new Error('Playtest ' + kind + ' exceeds ' + limit / 1024 + ' KiB');
  if (file === '-') {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      size += bytes.length;
      if (size > limit) throw tooLarge();
      chunks.push(bytes);
    }
    return JSON.parse(decodeAgentTextBytes(Buffer.concat(chunks)));
  }
  const handle = await open(file, 'r');
  try {
    if ((await handle.stat()).size > limit) throw tooLarge();
    // Bound the read even if another writer grows the file after stat.
    const bytes = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > limit) throw tooLarge();
    return JSON.parse(decodeAgentTextBytes(bytes.subarray(0, bytesRead)));
  } finally { await handle.close(); }
}
export async function runGamePlaytestCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  const reportFile = gameReportPathFromArgs(args);
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_PLAYTEST_USAGE); return; }
    const { values } = parseArgs({ args: args.slice(1), options: {
      project: { type: 'string' }, script: { type: 'string' }, duration: { type: 'string' },
      'assert-genre': { type: 'string' }, 'assertions-file': { type: 'string' }, 'starter-inputs': { type: 'string' },
      preset: { type: 'string' }, seed: { type: 'string' }, 'list-presets': { type: 'boolean' }, viewport: { type: 'string' },
      json: { type: 'boolean' }, report: { type: 'string' }, 'daemon-url': { type: 'string' }, query: { type: 'string' },
      fast: { type: 'boolean' }, player: { type: 'string' }, walk: { type: 'boolean' }, health: { type: 'string' }, frozen: { type: 'string' }, 'keep-saves': { type: 'boolean' },
    } });
    const starter = values['starter-inputs'];
    if (starter !== undefined && (values.script !== undefined || values.preset !== undefined || values.seed !== undefined
      || values['list-presets'] || values['assert-genre'] !== undefined || values['assertions-file'] !== undefined || values.walk)) {
      throw new Error('--starter-inputs supplies its own script and gameplay checks. Omit other input, preset, walk and assertion flags.');
    }
    const inputs = starter === undefined ? undefined : gameStarterPlaytest(starter);
    if (starter !== undefined && !inputs) throw new Error('No starter inputs for that genre. Choose one of ' + starterGenres + '.');
    const assertGenre = starter ?? values['assert-genre'], assertionsFile = values['assertions-file'];
    const checking = assertGenre !== undefined || assertionsFile !== undefined;
    if (assertGenre !== undefined && assertionsFile !== undefined) throw new Error('Choose either --assert-genre or --assertions-file');
    if (checking && !inputs && (!values.script || values['list-presets'])) throw new Error('Gameplay assertions require --script with named capture steps');
    if (values.script === '-' && assertionsFile === '-') throw new Error('Only one of --script and --assertions-file can read stdin');
    if (values['list-presets']) { printGamePlaytestPresets(json); return; }
    if (values.preset !== undefined && values.script !== undefined) throw new Error('Use either --script or --preset, not both');
    if (values.seed !== undefined && values.preset === undefined) throw new Error('--seed needs a seeded --preset (random or monkey)');
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error('Project id required. ' + GAME_PLAYTEST_USAGE);
    const viewport = values.viewport === undefined ? undefined : parseGameViewportText(values.viewport);
    const request = parseGamePlaytestRequest({
      ...inputs,
      ...(values.preset !== undefined ? gamePlaytestPresetRequest(values.preset, values.seed, viewport) : {}),
      ...(viewport ? { viewport } : {}),
      ...(values.script ? { script: await readGamePlaytestScript(values.script) } : {}),
      ...(assertGenre !== undefined ? { assertGenre } : {}),
      ...(assertionsFile !== undefined ? { assertions: await readGamePlaytestScript(assertionsFile, 'assertions') } : {}),
      ...(values.duration !== undefined ? { durationMs: Number(values.duration) * 1000 } : {}),
      ...(values.query !== undefined ? { query: values.query } : {}),
      ...(values['keep-saves'] ? { keepSaves: true } : {}),
      ...(values.fast ? { fast: true } : {}), ...(values.player !== undefined ? { player: values.player } : {}),
      ...(values.walk ? { walk: true } : {}), ...(values.health !== undefined ? { health: values.health } : {}),
    });
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const prefix = base + '/api/projects/' + encodeURIComponent(projectId) + '/game/';
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = 'Bearer ' + process.env.PIXO_TOOL_TOKEN;
    const api = async <T>(suffix: string, body?: unknown): Promise<T> => {
      const response = await fetch(prefix + suffix, { headers, method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const data = await response.json() as T & { error?: { message?: string } };
      if (!response.ok) throw new Error(data?.error?.message ?? 'Playtest request failed (' + response.status + ')');
      return data;
    };
    let result: GamePlaytestResult;
    // Outside a run the daemon plays the game itself, and it plays only the game's own folder.
    if (values.frozen !== undefined && !process.env.PIXO_TOOL_TOKEN) throw new Error('--frozen works only for an agent inside a run');
    if (process.env.PIXO_TOOL_TOKEN) {
      const context = await api<GameVerifyContext>('verify/context');
      if (values.frozen !== undefined) context.projectDir = await frozenGameDir(context.frozenDir, values.frozen);
      const local = await playtestGame({ ...context, request, resolveTool: gameToolResolver(context.toolPaths),
        ...(context.webCaptureAvailable ? { captureWeb: input => api<GameWebCaptureResult>('verify/capture', input) } : {}) });
      result = await api<GamePlaytestResult>('verify/register', { result: { ...local, ...(values.frozen !== undefined ? { frozen: values.frozen } : {}) }, runId: context.runId ?? process.env.PIXO_RUN_ID });
    } else result = await api<GamePlaytestResult>('playtest', request);
    const assertions = result.playtest.assertions;
    if (checking && result.status === 'passed' && !assertions?.checks.length) throw new Error('No gameplay assertion results returned');
    if (result.status === 'passed' && assertions?.ok === false) result = { ...result, status: 'failed' };
    const moments = result.status !== 'unavailable' && values.frozen === undefined ? await gameMomentNotes({ base, projectId, headers }) : null;
    const told = { ...withPlayerNotes(result), ...moments?.json };
    const saved = await writeGameReport(values.report, told);
    if (json) process.stdout.write(gameReportJson(told));
    else {
      console.log('Playtest: ' + result.status + ' (' + result.playtest.durationMs + (result.playtest.fast ? ' ms game time' : ' ms')
        + (result.playtest.viewport ? ', ' + gameViewportText(result.playtest.viewport) : '')
        + (result.playtest.query ? ', ?' + result.playtest.query : '') + ')');
      if (result.playtest.walk) for (const line of gameWalkShortLines(result.playtest.walk)) console.log(line);
      const replay = gamePlaytestReplayHint(result.playtest);
      if (replay) console.log(replay);
      if (result.playtest.reasonCode) console.log(result.playtest.reasonCode);
      if (assertions) {
        const failures = assertions.checks.filter(check => !check.ok);
        console.log('Gameplay checks passed ' + (assertions.checks.length - failures.length) + '/' + assertions.checks.length);
        for (const check of failures) console.log('  ' + check.step + ' · ' + check.path + ' — ' + check.message);
      }
      for (const guidance of result.missingToolGuidance ?? []) console.log(guidance.hint);
      for (const { atMs, state } of result.playtest.states ?? []) console.log((atMs / 1000).toFixed(0) + ' s: ' + JSON.stringify(state));
      for (const line of gameReloadLines(result.playtest.reloads ?? [])) console.log(line);
      if (result.playtest.fps) console.log('FPS avg/min: ' + result.playtest.fps.avg.toFixed(1) + '/' + result.playtest.fps.min.toFixed(1));
      if (result.playtest.freezes?.length) console.log(gameFreezeText(result.playtest.freezes));
      const { look, walk, watch } = result.playtest, seen = [...look ? gameLookLines(look) : [], ...watch ? gameWatchLines(watch) : []];
      if (seen.length) console.log(['Seen from outside:', ...seen].join('\n- '));
      if (walk) {
        console.log(['Walk:', ...gameWalkLines(walk), ...walk.maps ?? []].join('\n- '));
        if (walk.image) console.log((walk.hero ? 'Where its feet went (yellow), were stopped (red) and it was lost (pink): ' : 'What the game showed: ') + walk.image.path);
        if (walk.hits) console.log('What cost it health, pushed it or hid it: ' + walk.hits.path);
      }
      if (result.playtest.overview) console.log('Overview (every frame in one image): ' + result.playtest.overview.path);
      for (const { name, atMs, durationMs, pictures, image } of result.playtest.bursts ?? []) {
        console.log('Burst ' + name + ' (' + pictures + ' pictures from ' + (atMs / 1000).toFixed(1) + ' s over ' + (durationMs / 1000).toFixed(1) + ' s, close up in one image): ' + image.path);
      }
      for (const { step, target, image, closeups, drawing } of result.playtest.comparisons ?? []) {
        console.log(step + ' beside ' + target + ': ' + image.path + (closeups ? ' (close up: ' + closeups.path + ')' : ''));
        if (drawing?.length) console.log(['Measured there:', ...drawing.map(gameDrawingFaultText)].join('\n- '));
      }
      for (const frame of result.playtest.frames) console.log('Frame: ' + frame.path + ' (' + frame.atMs + ' ms)');
      for (const error of result.playtest.pageErrors) console.log(error);
      for (const message of result.playtest.console) console.log(message.level + ': ' + message.text);
      for (const step of result.steps) console.log('Log: ' + step.logRef + (step.message ? '\n' + step.message : ''));
      for (const line of [...gameOpenFaultLines(result.open ?? []), ...moments?.lines ?? []]) console.log(line);
      if (saved) console.log('Report: ' + saved);
    }
    if (result.status !== 'passed') process.exitCode = result.status === 'unavailable' ? 2 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await writeGameErrorReport(reportFile, { message });
    if (json) process.stdout.write(JSON.stringify({ error: { message } }) + '\n'); else process.stderr.write(message + '\n');
    process.exitCode = 1;
  }
}
