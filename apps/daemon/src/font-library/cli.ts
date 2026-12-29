import { readFile } from 'node:fs/promises';
import { text as readStream } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import {
  PRODUCT_CLI_NAME, type ApiErrorResponse, type FontLibraryAddRequest, type FontLibraryAddResponse, type FontLibrarySearchResponse,
} from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { missingFileLines } from '../free-library/missing.js';

const USAGE = `${PRODUCT_CLI_NAME} font search [words...] [--style <key>] [--language zh|en] [--json]
${PRODUCT_CLI_NAME} font add <id or style> [<id or style> ...] [--text <text> | --text-file <path|->]
    [--project <id>] [--folder <project-relative folder>] [--json]

OpenPixo's free fonts for games: sans, serif, brush, cartoon, pixel, fantasy, scifi, horror and more. The zh fonts
draw Simplified Chinese and Latin letters, the en fonts Latin letters only. \`search\` without words lists them all.
\`add\` takes a font's id, or a style: then --text decides between a Chinese and an English font. It puts the font
and its licence in the engine's usual font folder (or --folder), beside font-library.json, which records
where it came from. --text or --text-file (a string table, for example; - reads stdin) names the characters the font lacks.
Every font is under the SIL Open Font License: it may ship in a sold game with its licence file.
Downloads need a signed-in OpenPixo account and cost nothing.`;

function formatSearch(result: FontLibrarySearchResponse): string {
  const lines = result.message ? [result.message] : [];
  const styles = new Map(result.styles.map(style => [style.key, `${style.key} (${style.en})`]));
  lines.push(...result.fonts.map(font => [font.id, `${font.title}${font.titleZh ? ` ${font.titleZh}` : ''}`, styles.get(font.style) ?? font.style, font.language === 'zh' ? 'Chinese and English' : 'English only',
    `weight ${font.weight}`, font.body ? 'titles and long text' : 'titles', ...(font.pixelSize ? [`drawn for ${font.pixelSize}px`] : []),
    `${(font.bytes / 1_000_000).toFixed(1)} MB`].join('\t')));
  if (result.fonts.length) lines.push(`Add with: ${PRODUCT_CLI_NAME} font add <id> --text "<the game's text>"`);
  else if (result.syncedAt) lines.push(`Nothing matches. \`${PRODUCT_CLI_NAME} font search\` lists every font.`);
  return lines.join('\n');
}

function formatAdded(result: FontLibraryAddResponse, folder: string | undefined): string {
  if (result.message) return result.message;
  const lines = result.added.flatMap(font => [
    `${font.alreadyPresent ? 'Already there' : 'Added'}: ${font.id} → ${font.path}`,
    `  Family "${font.family}", weight ${font.weight}, licence ${font.license}`,
    ...(font.pixelSize ? [`  Pixel font: draw it at ${font.pixelSize}px or a whole multiple.`] : []),
    ...(font.missingCount ? [`  It lacks ${font.missingCount} character${font.missingCount === 1 ? '' : 's'} of that text: ${font.missing}${font.missingCount > [...font.missing ?? ''].length ? ' …' : ''}`] : []),
    ...(font.missing === '' ? ['  It has every character of that text.'] : []),
  ]);
  lines.push(result.licenseNote, ...missingFileLines(result.failed, { command: 'font', projectId: result.projectId, folder }));
  return lines.join('\n');
}

export async function runFontCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (!args.length || args.includes('--help') || args.includes('-h') || args[0] === 'help') { console.log(USAGE); return; }
    // `list` is what an agent tries first for a library this small.
    const command = args[0] === 'list' ? 'search' : args[0];
    if (command !== 'search' && command !== 'add') throw new Error(USAGE);
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      json: { type: 'boolean' }, 'daemon-url': { type: 'string' }, style: { type: 'string' }, language: { type: 'string' },
      text: { type: 'string' }, 'text-file': { type: 'string' }, project: { type: 'string' }, folder: { type: 'string' },
    } });
    let route: string;
    let body: FontLibraryAddRequest | undefined;
    if (command === 'add') {
      if (values.style) positionals.push(values.style);
      if (!positionals.length) throw new Error(USAGE);
      if (values.text !== undefined && values['text-file'] !== undefined) throw new Error('Give --text or --text-file, not both.');
      const projectId = values.project || process.env.PIXO_PROJECT_ID;
      if (!projectId) throw new Error('Name the game to add to with --project <id> (or run inside a game, where PIXO_PROJECT_ID is set).');
      const text = values['text-file'] === undefined ? values.text : [...new Set(values['text-file'] === '-' ? await readStream(process.stdin) : await readFile(values['text-file'], 'utf8'))].join('');
      body = { projectId, fonts: positionals, ...(values.folder ? { folder: values.folder } : {}), ...(text === undefined ? {} : { text }) };
      route = '/api/font-library/add';
    } else {
      const query = new URLSearchParams();
      if (positionals.length) query.set('q', positionals.join(' '));
      if (values.style) query.set('style', values.style);
      if (values.language) query.set('language', values.language);
      route = `/api/font-library${query.size ? `?${query}` : ''}`;
    }
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
    const response = await fetch(`${base}${route}`, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json().catch(() => ({})) as (FontLibrarySearchResponse & FontLibraryAddResponse) & ApiErrorResponse;
    if (!response.ok) throw new Error(result.error?.message ?? `Request failed (${response.status})`);
    if (json) console.log(JSON.stringify(result, null, 2));
    else console.log(command === 'add' ? formatAdded(result, values.folder) : formatSearch(result));
    // Something is still missing, so a script does not take this for done.
    if (command === 'add' && result.failed.length) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) console.log(JSON.stringify({ error: { message } }));
    else console.error(message);
    process.exitCode = 1;
  }
}
