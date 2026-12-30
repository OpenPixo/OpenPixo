import { parseArgs } from 'node:util';
import {
  PRODUCT_CLI_NAME, type ApiErrorResponse, type SoundLibraryAddRequest, type SoundLibraryAddResponse, type SoundLibraryItem,
  type SoundLibrarySearchResponse, type SoundLibraryVocabulary,
} from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { missingFileLines } from '../free-library/missing.js';
import { runSoundBeatsCli } from './beats-cli.js';

const USAGE = `${PRODUCT_CLI_NAME} sound search [words...] [--kind music|sfx] [--style <key>] [--genre <key>] [--category <key>]
    [--group <key>] [--feel <key> | --mood <key>] [--min-seconds <s>] [--max-seconds <s>] [--loop]
    [--limit <n>] [--offset <n>] [--json]
${PRODUCT_CLI_NAME} sound filters [--json]
${PRODUCT_CLI_NAME} sound add <id> [<id> ...] [--project <id>] [--folder <project-relative folder>] [--json]
${PRODUCT_CLI_NAME} sound beats <file> [<file> ...] [--bpm <tempo>] [--json]

OpenPixo's free sound library: music tracks by kind of game, genre and mood, and sound effects by style,
category, group, feel and length. Downloads need a signed-in OpenPixo account. \`add\` puts each file in
the engine's usual audio folder (or --folder) beside sound-library.json, which records where it came from.
Files are MP3; convert a loop with \`${PRODUCT_CLI_NAME} asset audio convert --format ogg\` before looping it.
\`beats\` is for games played to their music: it writes <track>.beats.json beside the track, { bpm, beats, driftMs },
with the second of every beat as it is heard. Counting beats from the tempo drifts away from most tracks.`;

function itemLine(item: SoundLibraryItem): string {
  const where = item.kind === 'music' ? item.genre ?? '' : `${item.category ?? ''}/${item.group ?? ''}`;
  return [item.id, item.kind, item.title, where, item.style, item.feel.join(','), `${item.seconds}s`,
    ...(item.loop ? ['loop'] : []), ...(item.bpm ? [`${item.bpm} BPM`] : [])].join('\t');
}

export function formatSoundSearch(result: SoundLibrarySearchResponse, offset = 0): string {
  const lines: string[] = [];
  if (result.message) lines.push(result.message);
  lines.push(...result.items.map(itemLine));
  if (result.items.length) {
    lines.push(`${offset + result.items.length} of ${result.total}. Add with: ${PRODUCT_CLI_NAME} sound add <id> [<id> ...]`);
  } else if (result.vocabulary) {
    lines.push(`No match among the library's sounds. \`${PRODUCT_CLI_NAME} sound filters\` lists the words to search with.`);
  }
  return lines.join('\n');
}

export function formatSoundFilters(vocabulary: SoundLibraryVocabulary): string {
  const row = (name: string, labels: { key: string; en: string }[]) => `${name}: ${labels.map(label => `${label.key} (${label.en})`).join(', ')}`;
  return [
    'Music',
    row('  --style (kind of game)', vocabulary.music.styles),
    row('  --genre', vocabulary.music.genres),
    row('  --mood', vocabulary.music.moods),
    'Sound effects',
    row('  --style', vocabulary.sfx.styles),
    row('  --category', vocabulary.sfx.categories),
    `  --group: ${vocabulary.sfx.groups.map(group => `${group.key} (${group.category}: ${group.en})`).join(', ')}`,
    row('  --feel', vocabulary.sfx.feels),
  ].join('\n');
}

function formatAdded(result: SoundLibraryAddResponse, folder: string | undefined): string {
  if (result.message) return result.message;
  const lines = result.added.map(file => file.alreadyPresent
    ? `Already there: ${file.id} → ${file.path}`
    : `Added ${file.id} → ${file.path}`);
  const records = [...new Set(result.added.map(file => file.record))];
  lines.push(`Where each file came from: ${records.join(', ')}`);
  if (result.added.some(file => file.loop)) lines.push(`Loops are MP3: convert them with \`${PRODUCT_CLI_NAME} asset audio convert --format ogg\` before looping.`);
  lines.push(result.termsNote, ...missingFileLines(result.failed, { command: 'sound', projectId: result.projectId, folder }));
  return lines.join('\n');
}

export async function runSoundCli(args: string[]): Promise<void> {
  const json = args.includes('--json');
  try {
    if (!args.length || args.includes('--help') || args.includes('-h') || args[0] === 'help') { console.log(USAGE); return; }
    const command = args[0];
    if (command === 'beats') { await runSoundBeatsCli(args.slice(1)); return; }
    if (command !== 'search' && command !== 'add' && command !== 'filters') throw new Error(USAGE);
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
      kind: { type: 'string' }, style: { type: 'string' }, genre: { type: 'string' }, category: { type: 'string' },
      group: { type: 'string' }, feel: { type: 'string' }, mood: { type: 'string' },
      'min-seconds': { type: 'string' }, 'max-seconds': { type: 'string' }, loop: { type: 'boolean' },
      limit: { type: 'string' }, offset: { type: 'string' },
      project: { type: 'string' }, folder: { type: 'string' },
    } });
    let route: string;
    let body: SoundLibraryAddRequest | undefined;
    if (command === 'add') {
      if (!positionals.length) throw new Error(USAGE);
      const projectId = values.project || process.env.PIXO_PROJECT_ID;
      if (!projectId) throw new Error(`Name the game to add to with --project <id> (or run inside a game, where PIXO_PROJECT_ID is set).`);
      body = { projectId, ids: positionals, ...(values.folder ? { folder: values.folder } : {}) };
      route = '/api/sound-library/add';
    } else {
      const query = new URLSearchParams();
      if (command === 'filters') {
        if (positionals.length) throw new Error(USAGE);
        query.set('limit', '1');
      } else {
        if (positionals.length) query.set('q', positionals.join(' '));
        for (const name of ['kind', 'style', 'genre', 'category', 'group'] as const) if (values[name]) query.set(name, values[name]);
        if (values.feel || values.mood) query.set('feel', (values.feel ?? values.mood)!);
        if (values['min-seconds']) query.set('minSeconds', values['min-seconds']);
        if (values['max-seconds']) query.set('maxSeconds', values['max-seconds']);
        if (values.loop) query.set('loop', 'true');
        if (values.limit) query.set('limit', values.limit);
        if (values.offset) query.set('offset', values.offset);
      }
      route = `/api/sound-library${query.size ? `?${query}` : ''}`;
    }
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
    const response = await fetch(`${base}${route}`, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await response.json().catch(() => ({})) as (SoundLibrarySearchResponse & SoundLibraryAddResponse) & ApiErrorResponse;
    if (!response.ok) throw new Error(result.error?.message ?? `Request failed (${response.status})`);
    if (command === 'filters') {
      if (json) console.log(JSON.stringify({ vocabulary: result.vocabulary, notice: result.notice, message: result.message }, null, 2));
      else console.log(result.vocabulary ? formatSoundFilters(result.vocabulary) : result.message ?? 'The library has not been read yet.');
      return;
    }
    if (json) console.log(JSON.stringify(result, null, 2));
    else console.log(command === 'add' ? formatAdded(result, values.folder) : formatSoundSearch(result, Number(values.offset ?? 0) || 0));
    // Something is still missing, so a script does not take this for done.
    if (command === 'add' && result.failed.length) process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) console.log(JSON.stringify({ error: { message } }));
    else console.error(message);
    process.exitCode = 1;
  }
}
