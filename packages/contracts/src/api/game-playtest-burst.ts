import { parseGameMoment } from './game-moments.js';
import type { GamePlaytestPoint, GamePlaytestStep } from './game-project.js';

/**
 * A moment filmed: pictures close together while the input goes on, cut to where the action is and
 * put into one image. 堕天 (2026-12-29) passed 23 played rounds and 14 compared screens, and its owner
 * found the fight broken within three minutes. The builder had looked at pictures 25 seconds apart, each
 * shown 317 pixels wide, where the hero is 16 pixels tall. Neither a heap of enemies nor a hit that
 * misses can be seen like that.
 */
export interface GamePlaytestBurst {
  burst: string;
  /** How long it films. Default 1.2. */
  seconds?: number;
  /** The middle of what is shown, in window pixels. Absent: where most of the picture changes. */
  around?: GamePlaytestPoint;
  /** 1 shows the whole window, 2 (the default) half its width, 4 a quarter. */
  zoom?: number;
  /** What it shows, by the plan's name for it (`game-moments.ts`). */
  moment?: string | string[];
}

export const GAME_BURST = {
  pictures: 12, perPlaytest: 3,
  seconds: 1.2, minSeconds: 0.4, maxSeconds: 6,
  zoom: 2, maxZoom: 8,
} as const;
export const GAME_BURST_FIELDS: readonly string[] = ['seconds', 'around', 'zoom', 'moment'];

/** What a capture host works through: a burst is only pictures between the other steps by then. */
export type GamePlaytestHostStep = Exclude<GamePlaytestStep, GamePlaytestBurst> | { picture: string };

/** `#` keeps the pictures of a burst apart from every name a script can give. */
export const gameBurstLabel = (name: string, index: number): string => `${name}#${index + 1}`;
/** The burst a picture belongs to, or null for any other picture. */
export function gameBurstOf(label: string | undefined): string | null {
  return /^([\w-]{1,64})#\d{1,2}$/.exec(label ?? '')?.[1] ?? null;
}

/** When its pictures are due, in whole milliseconds after it began. */
export function gameBurstTimes({ seconds = GAME_BURST.seconds }: Pick<GamePlaytestBurst, 'seconds'>): number[] {
  return Array.from({ length: GAME_BURST.pictures }, (_, index) => Math.round(seconds * 1000 * index / (GAME_BURST.pictures - 1)));
}

/** A burst as a script or a player asks for it. `wrong` says what is wrong with it, in the words of either. */
export function parseGameBurst(value: Record<string, unknown>, point: (at: unknown) => GamePlaytestPoint, wrong: (why: string) => never): GamePlaytestBurst {
  const { burst, seconds, around, zoom } = value;
  const within = (number: unknown, low: number, high: number): number | undefined => {
    if (number === undefined || number === null) return undefined;
    if (typeof number !== 'number' || !(number >= low && number <= high)) return wrong(`a burst takes "seconds" from ${GAME_BURST.minSeconds} to ${GAME_BURST.maxSeconds} and "zoom" from 1 to ${GAME_BURST.maxZoom}.`);
    return number;
  };
  if (typeof burst !== 'string' || !/^[\w-]{1,64}$/.test(burst)) return wrong('a burst name has 1 to 64 letters, digits, _ and -.');
  const length = within(seconds, GAME_BURST.minSeconds, GAME_BURST.maxSeconds), closer = within(zoom, 1, GAME_BURST.maxZoom);
  return { burst, ...(length === undefined ? {} : { seconds: length }), ...(around === undefined || around === null ? {} : { around: point(around) }), ...(closer === undefined ? {} : { zoom: closer }),
    ...(value.moment === undefined || value.moment === null ? {} : { moment: parseGameMoment(value.moment, wrong) }) };
}

/**
 * The script with its bursts laid out as single pictures between and during the other steps. Input
 * goes on while a burst films, so a held button or a drag is seen from its start to its end.
 */
export function gamePlaytestHostSteps(script: readonly GamePlaytestStep[]): GamePlaytestHostStep[] {
  const steps: GamePlaytestHostStep[] = [], due: { at: number; label: string }[] = [];
  let now = 0;
  const pass = (ms: number) => {
    const until = now + ms;
    while (due.length && due[0]!.at <= until) {
      const { at, label } = due.shift()!;
      if (at > now) { steps.push({ wait: at - now }); now = at; }
      steps.push({ picture: label });
    }
    if (until > now) steps.push({ wait: until - now });
    now = until;
  };
  const filmed = (ms: number) => Boolean(due.length && due[0]!.at <= now + ms);
  for (const step of script) {
    if ('burst' in step) {
      due.push(...gameBurstTimes(step).map((ms, index) => ({ at: now + ms, label: gameBurstLabel(step.burst, index) })));
      due.sort((a, b) => a.at - b.at);
      pass(0);
    } else if ('wait' in step) {
      if (filmed(step.wait)) pass(step.wait); else { steps.push(step); now += step.wait; }
    } else if ('press' in step && filmed(step.holdMs ?? 80)) {
      steps.push({ key: step.key, down: true }); pass(step.holdMs ?? 80); steps.push({ key: step.key, down: false });
    } else if ('drag' in step && filmed(step.drag.durationMs ?? 300)) {
      const { from, to, durationMs = 300 } = step.drag, count = Math.max(1, Math.min(30, Math.round(durationMs / 33)));
      steps.push({ mouseDown: from });
      for (let i = 1; i <= count; i++) {
        pass(Math.round(durationMs * i / count) - Math.round(durationMs * (i - 1) / count));
        if (i < count) steps.push({ move: [from[0] + (to[0] - from[0]) * i / count, from[1] + (to[1] - from[1]) * i / count] });
      }
      steps.push({ mouseUp: to });
    } else {
      steps.push(step);
      now += 'press' in step ? step.holdMs ?? 80 : 'drag' in step ? step.drag.durationMs ?? 300 : 0;
    }
  }
  if (due.length) pass(due.at(-1)!.at - now);
  return steps;
}
