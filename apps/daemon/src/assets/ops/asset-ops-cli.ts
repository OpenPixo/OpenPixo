import { PRODUCT_CLI_NAME } from '@openpixo/contracts';
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { ASSET_OP_NAMES, type AssetOpName, type AssetOpReport, type AssetOpRequest, type IsoCutDetail, type IsoLayoutDetail } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';

/** First argv tokens of `pixo asset ...` this module handles (e.g. `resize`, `slice`, `audio`). */
export const ASSET_OP_COMMANDS: ReadonlySet<string> = new Set(['resize', 'trim', 'slice', 'pack', 'export-spritesheet', 'pixelate', 'palette', 'seamless-check', 'remove-bg', 'frames', 'video-frames', 'audio', 'iso']);

const USAGE = `${PRODUCT_CLI_NAME} asset <op> <inputs...> [--project <id>] [--out <rel-dir>] [--json] [--dry-run]
  resize          --width/--height <px> | --scale <factor> [--filter nearest|lanczos]
  trim            [--padding <px>]
  slice           --grid CxR | --cell WxH [--margin <px>] [--spacing <px>] [--frame-columns N]
  pack            [--max-size <px>] [--padding <px>] [--format texturepacker-json|godot-tres]
  export-spritesheet [--format auto|godot|phaser|aseprite] [--columns N] [--animations down,left,...] [--fps N | --loop-seconds S] [--name <stem>] [--no-loop]
                  [--order by-cell]: inputs are whole-grid pictures sliced in turn (every cell of picture 1, then picture 2...);
                  cell N of every picture becomes animation N. Also writes <stem>.sheet.json (cell size, columns, animations, fps).
  pixelate        --size <longest-side-px> | --pixel-size <grid-unit-px> [--palette gameboy|pico8|grayscale|<file.gpl|file.hex>] [--dither none|ordered]
                  [--sample nearest|average] [--small]: --sample average blends each block (painted or generated art)
                  and makes every pixel fully solid or clear; --small keeps the small picture instead of enlarging it back.
  palette         --colors <1-256> [--apply] [--palette gameboy|pico8|grayscale|<file>]
  seamless-check
  remove-bg       --mode chroma --color <RRGGBB|auto> [--tolerance <0-255>] (model deferred)
                  [--softness <0-255>] [--despill]: soft green/blue-screen key for video frames; the edge fades
                  over --softness and --despill takes the screen tint off it.
                  [--from-edges]: clears only the background the picture's edge reaches, so the same colour inside
                  the subject stays; --color auto keys the edge's most common colour.
  frames check    <frame files in order...>   Measures each frame (drawn box, feet line and centre, empty,
                  touching the edge) and reports the set in "summary": feet moving, sliding, size drift,
                  empty frames, plus one plain sentence per problem in summary.issues. Writes no images.
                  --match <a.png,b.png,...>: also says when the character is larger or smaller than in these frames.
  frames align    <frame files in order...> [--canvas WxH] [--padding <px>] [--match <a.png,b.png,...> | --match-height] [--filter nearest|lanczos]
                  Writes every frame on one canvas with one scale, feet on one line at the bottom centre.
                  --canvas scales them all by the same factor to fit; --match-height first evens out
                  drawings a model made taller or shorter (not for a crouch or jump). --match draws the character
                  as large as in finished frames of another state (its idle, in the same order of directions); the
                  canvas is theirs, or larger when a pose needs it.
  video-frames    <video.mp4> [--count N] [--fps N] [--drop-repeated-end]
                  One PNG per frame in time order. --count keeps N spread evenly; --drop-repeated-end drops a last
                  frame that repeats the first (a clip that loops back to its start image).
  iso layout      <scene.json> | --scene-file <path|->   Agents' isometric kit (skills/game-art-set/references/isometric-kit.md):
                  prints a ref: handle and the pieces. Writes nothing into the project.
  iso cut         <painted.png> --layout <ref:...> [--grow <px>] [--background <RRGGBB>]   Writes one sprite per piece
                  and sprites.json, and reports the fit per piece with a check image. On a strong background
                  (#ff00ff, #00ff00) a piece keeps all paint joined to it; --grow (0-64) limits how far out of its shape.
                  On any other one the limit is 16 unless --grow says more.
  audio normalize --lufs <target>
  audio trim      --silence-threshold <dB>
  audio loop      --crossfade-ms <ms>
  audio convert   --format wav|ogg|mp3 [--sample-rate <Hz>]
Outputs default to derived/<op>/<original-relative-path> (PNG/WAV unless specified).
Dry runs plan outputs without writing. Existing outputs are skipped.`;

const NUMERIC_FLAGS = new Set(['width', 'height', 'scale', 'padding', 'margin', 'spacing', 'max-size', 'size', 'pixel-size', 'frame-columns', 'colors', 'tolerance', 'lufs', 'crossfade-ms', 'sample-rate', 'columns', 'fps', 'count', 'softness', 'loop-seconds', 'grow']);
const STRING_FLAGS = ['filter', 'grid', 'cell', 'format', 'palette', 'dither', 'mode', 'color', 'model', 'silence-threshold', 'name', 'animations', 'canvas', 'match', 'order', 'sample', 'layout', 'background', 'scene-file'];

export async function runAssetOpCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (!args.length || args.includes('--help') || args.includes('-h')) { console.log(USAGE); return; }
    const grouped = args[0] === 'audio' || args[0] === 'frames' || args[0] === 'iso';
    const op = (grouped ? `${args[0]}-${args[1]}` : args[0]) as AssetOpName;
    if (!ASSET_OP_NAMES.includes(op)) throw new Error(`Unknown asset operation. ${USAGE}`);
    const rest = args.slice(grouped ? 2 : 1);
    // parseArgs treats a separate negative string as an option; accept --lufs -16 too.
    const normalized: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const value = rest[i]!;
      if (value.startsWith('--') && (NUMERIC_FLAGS.has(value.slice(2)) || value === '--silence-threshold') && /^-\d/.test(rest[i + 1] ?? '')) normalized.push(`${value}=${rest[++i]}`);
      else normalized.push(value);
    }
    const { values, positionals } = parseArgs({ args: normalized, allowPositionals: true, options: {
      ...Object.fromEntries([...NUMERIC_FLAGS, ...STRING_FLAGS].map(flag => [flag, { type: 'string' as const }])),
      project: { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, apply: { type: 'boolean' }, 'no-loop': { type: 'boolean' }, 'match-height': { type: 'boolean' },
      despill: { type: 'boolean' }, 'drop-repeated-end': { type: 'boolean' }, small: { type: 'boolean' }, 'from-edges': { type: 'boolean' },
      'daemon-url': { type: 'string' }, workspace: { type: 'string' }, 'workspace-member': { type: 'string' },
    } });
    json = values.json === true;
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error('Pass --project <id> or set PIXO_PROJECT_ID');
    const sceneFile = (values as Record<string, string | boolean | undefined>)['scene-file'];
    if (sceneFile !== undefined && op !== 'iso-layout') throw new Error('--scene-file is for iso layout only');
    if (!positionals.length && sceneFile === undefined) throw new Error('At least one project-relative input is required');
    const params: Record<string, unknown> = {};
    if (values.apply) params.apply = true;
    if (values['no-loop']) params.loop = false;
    if (values['match-height']) params.matchHeight = true;
    if (values.despill) params.despill = true;
    if (values['drop-repeated-end']) params.dropRepeatedEnd = true;
    if (values.small) params.enlarge = false;
    if (values['from-edges']) params.fromEdges = true;
    // The scene travels in the request, so it never has to be saved into the project.
    if (sceneFile !== undefined) params.scene = sceneFile === '-' ? await readStdin() : await readFile(String(sceneFile), 'utf8');
    for (const flag of [...NUMERIC_FLAGS, ...STRING_FLAGS]) {
      const value = (values as Record<string, string | boolean | undefined>)[flag];
      if (value === undefined || flag === 'scene-file') continue;
      const key = flag.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      params[key] = NUMERIC_FLAGS.has(flag) ? Number(value) : value;
      if (NUMERIC_FLAGS.has(flag) && !Number.isFinite(params[key])) throw new Error(`--${flag} must be numeric`);
    }
    const request: AssetOpRequest = { op, inputs: positionals, params, ...(values.out ? { out: String(values.out) } : {}), dryRun: values['dry-run'] === true };
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
    const response = await fetch(`${base}/api/projects/${encodeURIComponent(String(projectId))}/asset-ops`, { method: 'POST', headers, body: JSON.stringify(request) });
    const report = await response.json() as AssetOpReport & { error?: string | { message?: string } };
    if (!response.ok) throw new Error(typeof report.error === 'string' ? report.error : report.error?.message ?? `Asset operation failed (${response.status})`);
    if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else {
      for (const item of report.results) console.log(`${item.status}\t${item.source}${item.output ? ` -> ${item.output}` : ''}${item.extraOutputs?.length ? ` (+${item.extraOutputs.length} files)` : ''}${item.error ? `: ${item.error}` : ''}`);
      console.log(`${report.dryRun ? 'Planned: ' : ''}${report.counts.succeeded} succeeded, ${report.counts.skipped} skipped, ${report.counts.failed} failed; originals ${report.originalsPreserved ? 'preserved' : 'CHANGED'}`);
      if (report.summary) {
        const summary = report.summary;
        console.log(`Frames: ${summary.frames}; feet move ${summary.baselineSpreadPx} px up/down, body ${summary.feetXSpreadPx} px sideways; height drift ${summary.heightDriftPercent}%${summary.sizeAgainstMatchPercent === undefined ? '' : `; size against the matched frames ${summary.sizeAgainstMatchPercent > 0 ? '+' : ''}${summary.sizeAgainstMatchPercent}%`}`);
        for (const issue of summary.issues) console.log(`- ${issue}`);
        if (summary.ok) console.log('The frames hold steady.');
      }
      for (const item of report.results) if (item.detail && report.op.startsWith('iso-')) printIsoDetail(report.op, item.detail);
      if (report.reportPath) console.log(`Report: ${report.reportPath}`);
    }
    if (report.counts.failed > 0 || !report.originalsPreserved) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

function printIsoDetail(op: AssetOpName, detail: Record<string, unknown>): void {
  if (op === 'iso-layout') {
    const layout = detail as unknown as IsoLayoutDetail;
    if (layout.ref) console.log(`Layout: ${layout.ref}\nImage: ${layout.image}`);
    for (const piece of layout.pieces) console.log(`  ${piece.id}\t${piece.name}\t${piece.guide ?? 'exact'}\t${piece.cut}\trect ${piece.rect.left},${piece.rect.top} ${piece.rect.width}x${piece.rect.height}\tanchor ${piece.anchorPx.join(',')}`);
    return;
  }
  const cut = detail as unknown as IsoCutDetail;
  for (const piece of cut.pieces) {
    const inner = Object.entries(piece.faces).filter(([, stats]) => stats?.medianSlope != null).map(([face, stats]) => `${face} ${stats!.medianSlope}`).join(', ');
    if (piece.guide !== 'exact') {
      console.log(`  ${piece.name}\t${piece.guide}\tsize ${piece.sizeRatio}\tbase ${piece.base ? piece.base.join(',') : '-'}\t${piece.foot ? `foot ${piece.foot.off.join(',')} (${piece.foot.width} px wide)\t` : ''}grid x ${piece.grid.x.medianSlope ?? '-'} z ${piece.grid.z.medianSlope ?? '-'}`);
      continue;
    }
    console.log(`  ${piece.name}\t${piece.cut}\tIoU ${piece.iou}\tcoverage ${piece.coverage}\toutline ${piece.outline.medianSlope ?? '-'}\tinside ${inner || '-'}\tgrid x ${piece.grid.x.medianSlope ?? '-'} z ${piece.grid.z.medianSlope ?? '-'}`);
  }
  for (const issue of cut.issues) console.log(`- ${issue}`);
  if (cut.ok) console.log('Every piece fits its layout.');
  if (cut.check) console.log(`Check image: ${cut.check}`);
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString('utf8');
}
