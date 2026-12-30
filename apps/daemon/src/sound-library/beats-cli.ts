import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PRODUCT_CLI_NAME, type SoundLibraryRecord } from '@openpixo/contracts';
import { BEAT_SAMPLE_RATE, findBeats } from '../assets/beats.js';
import { runFfmpeg } from '../assets/ops/audio.js';
import { SOUND_LIBRARY_RECORD } from './service.js';

/** Above this a player who presses on what they hear is told they are wrong. */
const STEADY_MS = 40;

/** The tempo the library gives for a track, also after it was converted to another format. */
async function libraryBpm(file: string): Promise<number | undefined> {
  try {
    const record = JSON.parse(await readFile(path.join(path.dirname(file), SOUND_LIBRARY_RECORD), 'utf8')) as SoundLibraryRecord;
    return record.files.find(entry => entry.id === path.parse(file).name)?.bpm;
  } catch { return undefined; }
}

/** `pixo sound beats`: where the beats of a track really are, for a game that is played to it. */
export async function runSoundBeatsCli(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { json: { type: 'boolean' }, bpm: { type: 'string' } } });
  if (!positionals.length) throw new Error(`Name a track: ${PRODUCT_CLI_NAME} sound beats <file> [<file> ...] [--bpm <tempo>] [--json]`);
  const given = values.bpm === undefined ? undefined : Number(values.bpm);
  if (given !== undefined && !(given >= 30 && given <= 300)) throw new Error('--bpm is a tempo from 30 to 300.');
  const tracks: { path: string; beatsFile: string | null; bpm?: number; beats?: number; firstSeconds?: number; driftMs?: number; note?: string }[] = [];
  for (const file of positionals) {
    await readFile(file).catch(() => { throw new Error(`There is no file ${file}.`); });
    const raw = await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-i', path.toNamespacedPath(path.resolve(file)), '-map', '0:a:0', '-ac', '1', '-ar', String(BEAT_SAMPLE_RATE), '-f', 'f32le', 'pipe:1']);
    const tempo = given ?? await libraryBpm(file);
    const found = findBeats(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - raw.length % 4)), tempo);
    if (!found) { tracks.push({ path: file, beatsFile: null, note: 'No beat to follow in it.' }); continue; }
    const beatsFile = path.join(path.dirname(file), `${path.parse(file).name}.beats.json`).replaceAll('\\', '/');
    await writeFile(beatsFile, `${JSON.stringify(found)}\n`);
    const notes = [
      ...(found.driftMs > STEADY_MS ? ['Its beat is not steady or hard to hear. For a game on the beat take another track.'] : []),
      ...(tempo === undefined ? ['The tempo is a guess and can be half or double. Pass --bpm when you know it.'] : []),
    ];
    tracks.push({ path: file, beatsFile, bpm: found.bpm, beats: found.beats.length, firstSeconds: found.beats[0]!, driftMs: found.driftMs, ...(notes.length ? { note: notes.join(' ') } : {}) });
  }
  if (values.json) { console.log(JSON.stringify({ tracks }, null, 2)); return; }
  for (const track of tracks) console.log([track.path, ...(track.beatsFile ? [`${track.bpm} BPM, ${track.beats} beats from ${track.firstSeconds} s, up to ${track.driftMs} ms from an even count → ${track.beatsFile}`] : []), ...(track.note ? [track.note] : [])].join('\n  '));
}
