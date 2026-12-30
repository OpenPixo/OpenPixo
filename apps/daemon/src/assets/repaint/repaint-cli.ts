import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { ASSET_REPAINT_DIR, PRODUCT_CLI_NAME, type AssetRepaintResult, type GameVerifyContext } from '@openpixo/contracts';
import { callerOf } from '../../game/picture/caller.js';
import { findPictures } from './files.js';
import { repaintName, runRepaint } from './job.js';

const MOST = 4;
export const ASSET_REPAINT_USAGE = `${PRODUCT_CLI_NAME} asset repaint <pictures...> --part "<what, and where it is>" --as "<what it becomes>" [--redraw] [--list] [--no-paint]
        [--name <name>] [--most <sheets>] [--wait <seconds>] [--model <image model>] [--project <id>] [--json]
  Changes one thing in all pictures of a figure, such as its cape, and leaves every other pixel as it was:
    ${PRODUCT_CLI_NAME} asset repaint "art/knight/*.png" --part "the cape" --as "deep red wool, same folds and patches"
  Name every picture that shows it, frames and packed sheets alike. They are painted side by side, about 25 figures for one paid picture, and written
  back under their own names. As they were they stay in ${ASSET_REPAINT_DIR}/<name>/before/, and a second wish for the same part starts from those.
    --redraw is for a part that gets another shape or pattern, such as another hat. Without it only colours change, and the drawing stays.
    --list prints how many paid pictures it takes, without making any. More than ${MOST} have to be allowed with --most.
    --no-paint takes the part over again from the paintings that are there.
    --wait is how long to wait (default 110). While a sheet is still being painted it exits with 2: run the same command again.
  --part and --as also take @<file> for a longer text.`;

export async function runAssetRepaintCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (!args.length || args.includes('--help') || args.includes('-h')) { console.log(ASSET_REPAINT_USAGE); return; }
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      part: { type: 'string' }, as: { type: 'string' }, redraw: { type: 'boolean' }, list: { type: 'boolean' }, 'no-paint': { type: 'boolean' }, name: { type: 'string' }, most: { type: 'string' },
      wait: { type: 'string' }, model: { type: 'string' }, project: { type: 'string' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    const part = await words(values.part), as = await words(values.as), wait = Number(values.wait ?? 110), most = Number(values.most ?? MOST), name = repaintName(values.name ?? part);
    if (!positionals.length || !part || !as) throw new Error(`Usage: ${ASSET_REPAINT_USAGE}`);
    if (!Number.isFinite(wait) || wait < 0 || wait > 3600) throw new Error('--wait must be 0 to 3600 seconds');
    if (!Number.isInteger(most) || most < 1) throw new Error('--most must be a number of sheets');
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error('Pass --project <id> or set PIXO_PROJECT_ID');
    const { project, get, painter } = await callerOf(projectId, values['daemon-url']), { projectDir, profile } = await get<GameVerifyContext>(`${project}/game/verify/context`);
    const files = await findPictures(projectDir, positionals), result = await runRepaint({ projectDir, name, files, most, godot: profile.engine === 'godot', wish: { part, as, redraw: values.redraw === true } }, {
      list: values.list === true, until: Date.now() + wait * 1000, painter: values.list || values['no-paint'] ? null : await painter(values.model), say: line => { if (!json) console.error(line); } });
    if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else console.log(told(result, files.length));
    if (result.status === 'painting') process.exitCode = 2;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
const words = async (value = ''): Promise<string> => (value.startsWith('@') ? (await readFile(value.slice(1), 'utf8')).replace(/^\uFEFF/u, '') : value).trim().replace(/\s+/gu, ' ').replace(/[.。]$/u, '');

function told({ name, status, sheets, figures, written, before, look, unsure }: AssetRepaintResult, files: number): string {
  if (status === 'listed') return `${sheets.total} paid picture${sheets.total === 1 ? '' : 's'} for ${figures} drawings in ${files} files${sheets.done ? `, ${sheets.done} of them already painted` : ''}`;
  if (status === 'painting') return `${sheets.done} of ${sheets.total} sheets are painted. Run the same command again to go on.`;
  return [`Changed ${written!.length} of ${files} pictures. As they were: ${before}`, `Look at every drawing before and after: ${look!.join(', ')}`,
    ...(unsure!.length ? ['Not sure about:', ...unsure!.map(line => `- ${line}`)] : []),
    `Something wrong there, or a bit of the part left out? Say it more exactly and run it again with --name ${name}: "the cape, also the strip of it behind the arm". It starts from the pictures as they were. Other words are painted anew, which is paid.`].join('\n');
}
