import {
  SOUND_LIBRARY_ID, type SoundLibraryGroupLabel, type SoundLibraryItem, type SoundLibraryKind, type SoundLibraryVocabulary,
} from '@openpixo/contracts';
import { FreeLibraryWireError } from '../free-library/list.js';
import { wireBaseUrl, wireChineseTitle as chineseTitle, wireKey as key, wireLabels, wireObject as object, wireText as text } from '../free-library/wire.js';

/**
 * Reads the cloud's `audio-library` answer field by field. Only what the app shows or needs is kept:
 * the site's own extras (descriptions a sound was made from, waveforms, where a track came from) are
 * dropped here, so they never reach the UI, the CLI, a prompt or a project. An entry that fails a
 * check is left out and the rest are kept; an answer that is not a library at all is refused.
 */

export { FreeLibraryWireError as SoundLibraryWireError };

export interface ParsedSoundLibrary {
  version: string;
  items: SoundLibraryItem[];
  vocabulary: SoundLibraryVocabulary;
}

const MAX_ITEMS = 10_000;
const FOLDER: Record<SoundLibraryKind, string> = { music: 'music', sfx: 'sfx' };

function keys(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 8) return null;
  const list = value.map(key);
  return list.every((entry): entry is string => entry !== null) ? [...new Set(list)] : null;
}

function seconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 3_600 ? value : null;
}

function item(kind: SoundLibraryKind, value: unknown, base: string): SoundLibraryItem | null {
  const entry = object(value);
  if (!entry) return null;
  const id = typeof entry.id === 'string' && entry.id.length <= 100 && SOUND_LIBRARY_ID.test(entry.id) ? entry.id : null;
  // The file is named after its id in the kind's folder, so an entry cannot point anywhere else.
  if (!id || entry.file !== `assets/${FOLDER[kind]}/${id}.mp3`) return null;
  const title = text(entry.title);
  const style = key(entry.style);
  const length = seconds(entry.seconds);
  if (!title || !style || length === null) return null;
  const common = { id, kind, title, titleZh: chineseTitle(entry.title_i18n), style };
  const url = new URL(entry.file, base).href;
  if (kind === 'music') {
    const genre = key(entry.genre);
    const moods = keys(entry.moods);
    const bpm = typeof entry.bpm === 'number' && Number.isInteger(entry.bpm) && entry.bpm > 0 && entry.bpm < 400 ? entry.bpm : null;
    if (!genre || !moods || bpm === null) return null;
    return { ...common, genre, feel: moods, bpm, seconds: length, loop: false, url };
  }
  const category = key(entry.category);
  const group = key(entry.group);
  const feel = keys(entry.feel);
  if (!category || !group || !feel || (entry.loop !== undefined && typeof entry.loop !== 'boolean')) return null;
  return { ...common, category, group, feel, seconds: length, loop: entry.loop === true, url };
}

function groupLabels(value: unknown): SoundLibraryGroupLabel[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: SoundLibraryGroupLabel[] = [];
  for (const entry of value.slice(0, 500)) {
    const label = object(entry);
    const category = key(label?.category);
    const k = key(label?.key);
    const en = text(label?.en);
    const zh = text(label?.zh);
    if (!category || !k || !en || !zh || seen.has(`${category}/${k}`)) continue;
    seen.add(`${category}/${k}`);
    list.push({ category, key: k, en, zh });
  }
  return list;
}

function vocabulary(value: unknown): SoundLibraryVocabulary {
  const music = object(object(value)?.music);
  const sfx = object(object(value)?.sfx);
  return {
    music: { styles: wireLabels(music?.styles), genres: wireLabels(music?.genres), moods: wireLabels(music?.moods) },
    sfx: { categories: wireLabels(sfx?.categories), groups: groupLabels(sfx?.groups), styles: wireLabels(sfx?.styles), feels: wireLabels(sfx?.feels) },
  };
}

export function parseSoundLibraryCatalog(value: unknown): ParsedSoundLibrary {
  const answer = object(value);
  if (!answer || !Array.isArray(answer.music) || !Array.isArray(answer.sounds)) {
    throw new FreeLibraryWireError('The sound library answered with something that is not a list of sounds.');
  }
  const version = text(answer.version, 100);
  if (!version) throw new FreeLibraryWireError('The sound library answered without a version.');
  const base = wireBaseUrl(answer.baseUrl, 'sound library');
  const seen = new Set<string>();
  const items: SoundLibraryItem[] = [];
  for (const [kind, list] of [['music', answer.music], ['sfx', answer.sounds]] as const) {
    for (const entry of list.slice(0, MAX_ITEMS)) {
      const parsed = item(kind, entry, base);
      // Ids are unique across both kinds: the first entry with an id wins.
      if (!parsed || seen.has(parsed.id)) continue;
      seen.add(parsed.id);
      items.push(parsed);
    }
  }
  return { version, items, vocabulary: vocabulary(answer.vocabulary) };
}
