// What a check found wrong at a place or on a screen, until the same check looked there again and no longer finds it.
//
// In the round of 2026-12-30 a walk said that people go through what is solid. The agent changed the map file, called it calibrated and never
// walked again. Every later check looked at something else and passed, and in the finished game people stood inside of things. So what a check
// is sure of stays open, and the next ones say so. It only tells: no check fails by it, and an agent may leave it and tell the user.
import type { GameDrawingFault } from './game-drawing.js';
import { GAME_MAP_WALK_FAULTS, type GameMapWalkFaultKind } from './game-map-walk.js';

/**
 * Beside a picture, what leaves no doubt, the worst first. A size, a colour or a focus can be another state of the game, and a part that is
 * not where it was painted can have walked away: four builds of 2026-12-31 were told 596 times that runners and arrows were "missing or
 * changed", and an agent then put clean badges back as ragged cuts of the picture.
 */
export const GAME_OPEN_SCREEN_FAULTS = ['missing-picture', 'small-text', 'font', 'enlarged', 'stretched'] as const satisfies readonly GameDrawingFault['kind'][];
export type GameOpenFaultKind = GameMapWalkFaultKind | (typeof GAME_OPEN_SCREEN_FAULTS)[number];
export const GAME_OPEN_FAULT_LIMITS = { told: 2, names: 3 } as const;

export interface GameOpenFault {
  kind: GameOpenFaultKind;
  /** How many things of a screen it is, and the first of them by name. */
  count: number; names: string[];
  /** When it was first found, in milliseconds since the epoch. It has been there in every look since. */
  since: number;
}
export interface GameOpenFinding {
  /** The map of the place a hero was sent through. Absent for a screen. */
  place?: string;
  /** The map file, or the picture the screen was put beside. */
  file: string;
  faults: GameOpenFault[];
  /** What looks there again, ready for a sentence. */
  again: string;
}

const order = [...GAME_MAP_WALK_FAULTS, ...GAME_OPEN_SCREEN_FAULTS] as readonly GameOpenFaultKind[];
const since = ({ faults }: GameOpenFinding) => Math.min(...faults.map(fault => fault.since));
/** Places first, then the screens that lack something, and of those the oldest. */
export function sortGameOpenFindings(findings: readonly GameOpenFinding[]): GameOpenFinding[] {
  const lacks = ({ faults }: GameOpenFinding) => faults.some(({ kind }) => kind === 'missing-picture');
  return findings.map(finding => ({ ...finding, faults: [...finding.faults].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)) }))
    .sort((a, b) => Number(!a.place) - Number(!b.place) || Number(lacks(b)) - Number(lacks(a)) || since(a) - since(b));
}

function ago(ms: number): string {
  const minutes = Math.round(ms / 60_000), hours = Math.round(minutes / 60);
  return minutes < 2 ? 'a minute ago' : minutes < 60 ? `${minutes} minutes ago` : hours < 2 ? 'an hour ago' : hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
}
const and = (parts: readonly string[]) => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;

function placeText(kinds: readonly GameOpenFaultKind[]): string[] {
  const through = [...(kinds.includes('hero-through') ? ['the hero'] : []), ...(kinds.includes('others-through') ? ['others'] : [])];
  return [...(through.length ? [`${through.join(' and ')} ${through[0] === 'the hero' && !through[1] ? 'walks' : 'walk'} through what the map calls solid`] : []),
    ...(kinds.includes('stopped') ? ['something stops the hero where the map is open'] : []), ...(kinds.includes('off-road') ? ['others leave their road'] : [])];
}
function screenText({ kind, count, names }: GameOpenFault): string {
  const some = names.join(', ') + (count > names.length ? ` and ${count - names.length} more` : ''), one = count === 1;
  switch (kind) {
    case 'missing-picture': return 'a picture is missing';
    case 'small-text': return one ? `a text is too small to read ("${some}")` : `${count} texts are too small to read`;
    case 'font': return `the game does not load the font ${some}`;
    case 'enlarged': return `${some} ${one ? 'is enlarged and looks' : 'are enlarged and look'} blurred`;
    default: return `${some} ${one ? 'is' : 'are'} squeezed out of shape`;
  }
}

/** The reminder at the end of a check that did not look there itself: a line for a place or screen, two at most, the second for all that are left. None when nothing is open. */
export function gameOpenFaultLines(findings: readonly GameOpenFinding[], now = Date.now()): string[] {
  const { told } = GAME_OPEN_FAULT_LIMITS, all = sortGameOpenFindings(findings), full = all.slice(0, all.length > told ? told - 1 : told), rest = all.slice(full.length);
  const lines = [...full.map(finding => `Found ${ago(now - since(finding))} and not seen repaired since: ${finding.place ? `in ${finding.place} ${and(placeText(finding.faults.map(({ kind }) => kind)))}`
    : `beside ${finding.file} ${and(finding.faults.map(screenText))}`}. Look again with ${finding.again}.`), ...(rest.length ? [`Not seen repaired either: ${rest.map(({ place, file }) => place ?? file).join(', ')}. \`--report <file>\` writes down what is wrong there and what looks again.`] : [])];
  return lines.map((line, i) => i === lines.length - 1 ? `${line} Tell the user what you leave as it is.` : line);
}
