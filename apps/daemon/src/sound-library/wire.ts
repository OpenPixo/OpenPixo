import {
  SOUND_LIBRARY_ID, type SoundLibraryGroupLabel, type SoundLibraryItem, type SoundLibraryKind, type SoundLibraryLabel, type SoundLibraryVocabulary,
} from '@openpixo/contracts';

/**
 * Reads the cloud's `audio-library` answer field by field. Only what the app shows or needs is kept:
 * the site's own extras (descriptions a sound was made from, waveforms, where a track came from) are
 * dropped here, so they never reach the UI, the CLI, a prompt or a project. An entry that fails a
 * check is left out and the rest are kept; an answer that is not a library at all is refused.
 */

export class SoundLibraryWireError extends Error {}

export interface ParsedSoundLibrary {
  version: string;
  items: SoundLibraryItem[];
  vocabulary: SoundLibraryVocabulary;
}

const MAX_ITEMS = 10_000;
const MAX_TEXT = 200;
const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const FOLDER: Record<SoundLibraryKind, string> = { music: 'music', sfx: 'sfx' };

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown, max = MAX_TEXT): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // eslint-disable-next-line no-control-regex
  return trimmed && trimmed.length <= max && !/[\u0000-\u001f\u007f]/u.test(trimmed) ? trimmed : null;
}

function key(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 64 && KEY.test(value) ? value : null;
}

function keys(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 8) return null;
  const list = value.map(key);
  return list.every((entry): entry is string => entry !== null) ? [...new Set(list)] : null;
}

function seconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 3_600 ? value : null;
}

/** An https address with no credentials, query or fragment, ending in `/`. */
function baseUrl(value: unknown): string {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new SoundLibraryWireError('The sound library answered with an invalid address.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/')) {
    throw new SoundLibraryWireError('The sound library answered with an address the app does not download from.');
  }
  return url.href;
}

function chineseTitle(value: unknown): string | null {
  return text(object(value)?.['zh-CN']);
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

function labels(value: unknown): SoundLibraryLabel[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: SoundLibraryLabel[] = [];
  for (const entry of value.slice(0, 500)) {
    const label = object(entry);
    const k = key(label?.key);
    const en = text(label?.en);
    const zh = text(label?.zh);
    if (!k || !en || !zh || seen.has(k)) continue;
    seen.add(k);
    list.push({ key: k, en, zh });
  }
  return list;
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
    music: { styles: labels(music?.styles), genres: labels(music?.genres), moods: labels(music?.moods) },
    sfx: { categories: labels(sfx?.categories), groups: groupLabels(sfx?.groups), styles: labels(sfx?.styles), feels: labels(sfx?.feels) },
  };
}

export function parseSoundLibraryCatalog(value: unknown): ParsedSoundLibrary {
  const answer = object(value);
  if (!answer || !Array.isArray(answer.music) || !Array.isArray(answer.sounds)) {
    throw new SoundLibraryWireError('The sound library answered with something that is not a list of sounds.');
  }
  const version = text(answer.version, 100);
  if (!version) throw new SoundLibraryWireError('The sound library answered without a version.');
  const base = baseUrl(answer.baseUrl);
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
