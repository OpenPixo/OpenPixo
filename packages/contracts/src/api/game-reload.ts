/**
 * A step of a web playtest that closes the game and opens it again as the same player.
 *
 * Agents are told to check that progress survives, and until 2026-12-30 no command could do it: every replay starts as a new
 * player. So they wrote a browser script of their own, which needs the user's permission, and two builds stood still for half an
 * hour. `{"reload": true}` loads the page again as a browser does. What the game saved stays, everything else is gone.
 *
 * The report compares the state at three moments: when the game had opened, right before it was closed, and when it was open
 * again. A value that had never changed says nothing about saving, so it is only counted. Both clocks and both capture hosts
 * share this file.
 */

export type GameReloadValue = string | number | boolean | null;
type Fields = Record<string, GameReloadValue>;
/** One field of the state. A value that is not there did not exist at that moment. */
export interface GameReloadField { name: string; opened?: GameReloadValue; before?: GameReloadValue; after?: GameReloadValue }
export interface GamePlaytestReload {
  /** On the clock of the round, which stands still meanwhile. */
  atMs: number;
  /** Real time until the game was there again. */
  tookMs: number;
  /** What had changed: first what is still there, then what began anew, then the rest. */
  fields: GameReloadField[];
  /** Fields that were the same all the time. */
  still: number;
}

export const GAME_RELOAD = {
  perPlaytest: 5,
  /** Real time before it closes. A save on its way to the disk arrives, and nobody closes a game within the same frame. */
  settleMs: 300,
  /** Longest real wait for the game to come back. */
  waitMs: 25_000,
  /** Real time that stays for the last picture and the reply. */
  reserveMs: 6000,
  /** The page is read once this long has passed without another file. */
  quietMs: 600,
  /** A state that has not come back by then is told as missing. */
  stateMs: 9000,
  fields: 48, name: 80, text: 80, listed: 10,
} as const;

/** Evaluated in the page: the plain fields of its state, deeper ones with their path, or null without `openpixoState()`. */
export const GAME_RELOAD_STATE = `(() => {
  if (typeof window.openpixoState !== 'function') return null;
  const fields = {}, plain = value => value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
  try {
    const state = window.openpixoState(); if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.then === 'function') throw new Error('it must return a plain object at once');
    for (let level = [['', state]], deep = 0; level.length && deep < 5; deep++) {
      const next = [];
      for (const [path, group] of level) for (const [key, value] of Object.entries(group)) {
        const name = path + key; if (Object.keys(fields).length >= ${GAME_RELOAD.fields} || !/^[\\p{L}\\p{N}_$.-]{1,${GAME_RELOAD.name}}$/u.test(name)) continue;
        if (plain(value)) fields[name] = typeof value === 'number' ? Math.round(value * 100) / 100 : typeof value === 'string' ? value.slice(0, ${GAME_RELOAD.text}) : value;
        else if (Array.isArray(value)) { const list = value.every(plain) ? JSON.stringify(value) : ''; if (list && list.length <= ${GAME_RELOAD.text}) fields[name] = list; else fields[name + '.length'] = value.length; }
        else if (value && typeof value === 'object') next.push([name + '.', value]);
      }
      level = next;
    }
    return fields;
  } catch (error) { return { openpixoState: ('failed: ' + String(error && error.message || error)).slice(0, ${GAME_RELOAD.text}) }; }
})()`;
/** Keeps the first state a page shows. A game may open with a logo, and says nothing about itself until its title is there. */
const OPENED = `(() => { let looks = 0; const look = () => { const state = ${GAME_RELOAD_STATE}; if (state) window.__pixoOpened = state; if ((!state || state.openpixoState) && ++looks < 200) setTimeout(look, 50); }; look(); return window.__pixoOpened || null; })()`;
/** That state and the one right before the game closes, and how far the clock of a fast round is ahead of the real one. Marks the page, so nobody takes it for the new one. */
const LEAVE = `(() => { const state = ${GAME_RELOAD_STATE}, clock = window.__openpixoClock; window.__pixoLeft = true; return { opened: window.__pixoOpened || null, state, ahead: clock ? clock.ahead() : 0 }; })()`;
/** Whether the new page is there and has loaded what it needs. */
const BACK = `(() => {
  if (window.__pixoLeft || document.readyState !== 'complete') return false;
  const now = performance.now(), last = Math.max(0, ...[...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')].map(one => one.loadEventEnd || one.responseEnd || 0));
  return now > ${GAME_RELOAD.stateMs} || now - last > ${GAME_RELOAD.quietMs} && typeof window.openpixoState === 'function';
})()`;

/** What a capture host has to do for it. */
export interface GameReloadHost {
  evaluate(code: string): Promise<unknown>;
  /** Loads the page again, as closing and opening the game does. `first` runs in the new page before the game's own scripts. */
  reload(first: string): Promise<void>;
  delay(ms: number): Promise<void>;
  /** Real time left before the whole capture is cut off. */
  remainingMs(): number;
}

/** Closes and opens the game of one replay, and remembers what its state was. */
export class GameReloads {
  readonly all: GamePlaytestReload[] = [];
  /** The game was closed and did not come back: the page has nothing more to tell. */
  lost = false;
  private opened: Fields | null = null;
  /** What the last reload is compared with once its page shows a state. */
  private open: ((after: Fields | null) => void) | null = null;
  constructor(private host: GameReloadHost) {}

  private async state(code: string): Promise<Fields | null> { return checkedFields(await this.host.evaluate(code).catch(() => null)); }
  /** A script that never ends keeps a page silent, so its answer is waited for no longer than the page itself. */
  private async back(limit: number): Promise<unknown> {
    let open = true;
    const silence = async () => { for (let waited = 0; open && waited < limit; waited += 500) await this.host.delay(500); return false; };
    try { return await Promise.race([this.host.evaluate(BACK).catch(() => false), silence()]); } finally { open = false; }
  }
  /** Once the game is open for the first time. */
  async begin(): Promise<void> { this.opened = await this.state(OPENED); }
  /** At the end of the round, for a page that needed longer to show a state. */
  async end(): Promise<void> { if (this.open && !this.lost) this.open(await this.state('window.__pixoOpened || null')); }
  /** `ready` asks the new page whether it can be played. `open` prepares it before its state is read. */
  async again(atMs: number, { ready, open = async () => {} }: { ready?: () => Promise<unknown>; open?: () => Promise<void> } = {}): Promise<void> {
    const { host } = this; this.lost = true;
    try {
      await host.delay(GAME_RELOAD.settleMs);
      const left = host.remainingMs(), limit = Math.max(0, Math.min(GAME_RELOAD.waitMs, left - GAME_RELOAD.reserveMs));
      const told = await host.evaluate(LEAVE).catch(() => null) as { opened?: unknown; state?: unknown; ahead?: unknown } | null;
      const opened = this.opened ?? checkedFields(told?.opened), before = checkedFields(told?.state); this.open?.(opened);
      const ahead = typeof told?.ahead === 'number' && Number.isFinite(told.ahead) ? Math.round(told.ahead) : 0;
      let refused: Error | undefined;
      // It may never settle. The new page is asked instead.
      void host.reload(ahead ? `window.__pixoAhead = ${ahead};` : '').catch((error: unknown) => { refused = error instanceof Error ? error : new Error(String(error)); });
      for (let waited = 0; await (ready ? ready() : this.back(limit)) !== true; waited += 100) {
        if (refused) throw refused;
        if (Math.max(waited, left - host.remainingMs()) >= limit) throw new Error(`It had not finished loading after ${Math.round(limit / 1000)} s.`);
        await host.delay(100);
      }
      const tookMs = Math.max(0, Math.round(left - host.remainingMs()));
      await open();
      const reload: GamePlaytestReload = { atMs: Math.round(atMs), tookMs, fields: [], still: 0 }; this.all.push(reload);
      const tell = (after: Fields | null) => { this.opened = after; this.open = after ? null : tell; Object.assign(reload, compared(opened, before, after)); };
      tell(await this.state(OPENED));
      this.lost = false;
    } catch (error) {
      throw new Error(`The game did not come back after the reload at ${seconds(atMs)}. ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function compared(opened: Fields | null, before: Fields | null, after: Fields | null): Pick<GamePlaytestReload, 'fields' | 'still'> {
  const kept: GameReloadField[] = [], anew: GameReloadField[] = [], rest: GameReloadField[] = []; let still = 0;
  for (const name of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    const one: GameReloadField = { name };
    for (const [moment, fields] of [['opened', opened], ['before', before], ['after', after]] as const) if (fields && Object.hasOwn(fields, name)) one[moment] = fields[name]!;
    if (one.before !== one.after) (one.after === one.opened ? anew : rest).push(one); else if (one.before !== one.opened) kept.push(one); else still++;
  }
  return { fields: [...kept, ...anew, ...rest].slice(0, GAME_RELOAD.fields), still };
}

const value = (one: unknown): one is GameReloadValue => one === null || typeof one === 'boolean' || (typeof one === 'number' && Number.isFinite(one)) || (typeof one === 'string' && one.length <= GAME_RELOAD.text);
const named = (name: unknown): name is string => typeof name === 'string' && /^[\p{L}\p{N}_$.-]{1,90}$/u.test(name);
/** The page answers for the game, so its fields are copied one by one. */
function checkedFields(told: unknown): Fields | null {
  if (!told || typeof told !== 'object' || Array.isArray(told)) return null;
  return Object.fromEntries(Object.entries(told).filter((entry): entry is [string, GameReloadValue] => named(entry[0]) && value(entry[1])).slice(0, GAME_RELOAD.fields));
}
/** Reloads as stored or sent, rebuilt field by field. Null when they are not. */
export function checkedGameReloads(told: unknown): GamePlaytestReload[] | null {
  if (!Array.isArray(told) || told.length > GAME_RELOAD.perPlaytest + 1) return null;
  const time = (ms: unknown): ms is number => typeof ms === 'number' && ms >= 0 && ms < 1e8, reloads: GamePlaytestReload[] = [];
  for (const item of told as (Partial<GamePlaytestReload> | null)[]) {
    if (!item || !time(item.atMs) || !time(item.tookMs) || !Number.isInteger(item.still) || item.still! < 0 || !Array.isArray(item.fields) || item.fields.length > GAME_RELOAD.fields) return null;
    const fields = item.fields.map((field: Partial<GameReloadField> | null): GameReloadField | null => {
      if (!field || !named(field.name)) return null;
      const all = (['opened', 'before', 'after'] as const).filter(key => field[key] !== undefined);
      return all.every(key => value(field[key])) ? { name: field.name, ...Object.fromEntries(all.map(key => [key, field[key]])) } : null;
    });
    if (fields.includes(null)) return null;
    reloads.push({ atMs: item.atMs, tookMs: item.tookMs, fields: fields as GameReloadField[], still: item.still! });
  }
  return reloads;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
const show = (one: GameReloadValue | undefined): string => one === undefined ? 'nothing' : typeof one === 'string' && !/^\[.*\]$/.test(one) ? JSON.stringify(one) : String(one);
/** Which fields a reload kept, which began anew, which are neither, and which the first screen does not name: a title has no health, and that says nothing about saving. */
export function gameReloadKinds({ fields }: GamePlaytestReload): Record<'kept' | 'anew' | 'other' | 'unsaid', GameReloadField[]> {
  const kinds: ReturnType<typeof gameReloadKinds> = { kept: [], anew: [], other: [], unsaid: [] };
  for (const one of fields) kinds[one.before === one.after ? 'kept' : one.after === undefined ? 'unsaid' : one.after === one.opened ? 'anew' : 'other'].push(one);
  return kinds;
}
/** What the player finds again, in plain words and one line for each reload. */
export function gameReloadLines(reloads: readonly GamePlaytestReload[]): string[] {
  const list = (fields: GameReloadField[], word: (one: GameReloadField) => string) => fields.slice(0, GAME_RELOAD.listed).map(word).join(', ') + (fields.length > GAME_RELOAD.listed ? ` and ${fields.length - GAME_RELOAD.listed} more` : '');
  const change = ({ name, before, after }: GameReloadField) => `${name} ${show(before)} -> ${show(after)}`;
  return reloads.map(reload => {
    const { atMs, tookMs, fields, still } = reload, { kept, anew, other, unsaid } = gameReloadKinds(reload), facts: string[] = [];
    if (!fields.length) facts.push(still ? 'No plain field of openpixoState() had changed before it, so this shows nothing about saving.' : 'The game has no openpixoState(), so only the pictures show what came back.');
    else if (!still && fields.every(({ after }) => after === undefined)) facts.push('openpixoState() was not there again.');
    else {
      facts.push(kept.length ? `Still as the player left it: ${list(kept, ({ name, before, opened }) => `${name} ${show(before)} (${show(opened)} when the game opened)`)}.` : 'Nothing that had changed was still there.');
      if (anew.length) facts.push(`Back to how the game opened: ${list(anew, change)}.`);
      if (other.length) facts.push(`Different: ${list(other, change)}.`);
      if (unsaid.length) facts.push(`Not in the state of the screen it opens with, so compare on one that has ${unsaid.length > 1 ? 'them' : 'it'}: ${list(unsaid, ({ name }) => name)}.`);
    }
    return `Closed at ${seconds(atMs)} and opened again as the same player, there after ${seconds(tookMs)}. ${facts.join(' ')}`;
  });
}
