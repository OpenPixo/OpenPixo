/**
 * Players that see nothing, for a playtest on the fast clock without a file: `--player still`.
 *
 * An agent's own player steers by the true positions in the state, so it finds a way through any round. These
 * do one thing and never look at the game itself. When one of them wins, or lives as long as somebody who tries,
 * the round asks nothing of a player. They look only at menus, to get past them.
 *
 * `playtest-godot-blind.ts` in the daemon does the same for Godot: change both together.
 */
export const GAME_BLIND_PLAYERS = {
  still: 'does nothing',
  circles: 'runs in circles',
  onward: 'only holds the way to the right',
  masher: 'hits J, K and Space and clicks into the middle',
} as const;
export type GameBlindPlayer = keyof typeof GAME_BLIND_PLAYERS;
export const isGameBlindPlayer = (name: unknown): name is GameBlindPlayer => typeof name === 'string' && Object.hasOwn(GAME_BLIND_PLAYERS, name);

/** How a blind player tells a menu from the game: by the words of the state, as `openpixoState()` names them. Upper and lower case are the same. */
export const GAME_BLIND_WORDS = {
  /** The state fields that name the screen. */
  screen: '^(?:game_?)?(?:screen|phase|mode|scene|stage|status|state)$',
  over: 'victory|defeat|game_?over|(?:^|_)(?:over|won|win|lost|lose|dead|died|failed|cleared|result|results|ending|summary|celebrating)(?:$|_)',
  won: 'victory|(?:^|_)(?:won|win|cleared|celebrating)(?:$|_)',
  menu: 'title|menu|intro|pick|choos|choice|select|level_?up|upgrade|shop|reward|dialog|story|pause|prepare|briefing|tutorial|help|confirm|draft|reply|lines|splash|loading|start',
  play: 'play|battle|fight|combat|run|explor|night|day|wave|board|round|active|aim|shoot|turn',
  /** Flags that are true while a menu lies over the game. */
  asks: '^(?:is_?)?(?:choosing|picking|level_?up|paused|(?:menu|dialog|modal|shop|pick)_?(?:open|visible))$',
  go: 'start|play|begin|continue|next|new game|^ok|confirm|choose|take|^go|开始|继续|确认|确定|下一|出发|选|进入|好的',
  avoid: 'quit|exit|setting|option|sound|music|volume|credit|reset|delete|back|title|menu|language|退出|设置|声|音|重置|删除|返回|标题|菜单|语言|跳过|skip',
} as const;

/** Game time between two tries to get past a menu. */
export const GAME_BLIND_TRY_MS = 500;

/** How a blind player got on, as the page or the game's process told it. */
export interface GameBlindRound { player: GameBlindPlayer; menus: number; playedMs: number; over: boolean; screen: string; atMs: number }
export function checkedGameBlindRound(value: unknown): GameBlindRound | null {
  const one = value as Partial<GameBlindRound> | null, whole = (count: unknown, most: number) => Number.isInteger(count) && (count as number) >= 0 && (count as number) <= most;
  return one && typeof one === 'object' && isGameBlindPlayer(one.player) && whole(one.menus, 10_000) && whole(one.playedMs, 3_700_000) && whole(one.atMs, 3_700_000) && typeof one.over === 'boolean' && typeof one.screen === 'string' && one.screen.length <= 80
    ? { player: one.player, menus: one.menus!, playedMs: one.playedMs!, over: one.over, screen: one.screen, atMs: one.atMs! } : null;
}
export function gameBlindRoundText({ player, menus, playedMs, over, screen, atMs }: GameBlindRound): string {
  const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`, at = screen ? ` at "${screen}"` : '', way = menus ? `got through ${menus} ${menus === 1 ? 'menu' : 'menus'} and ` : '';
  // A story is all choices.
  if (!playedMs && menus > 2) return `${player} (${GAME_BLIND_PLAYERS[player]}) went through ${menus} menus or choices and stood${at} after ${seconds(atMs)}.`;
  if (!playedMs) return `${player} (${GAME_BLIND_PLAYERS[player]}) never got into the game: it still stood${at} after ${seconds(atMs)}. Lead it in with --script.`;
  const won = over && new RegExp(GAME_BLIND_WORDS.won, 'i').test(screen);
  return `${player} (${GAME_BLIND_PLAYERS[player]}) ${way}played for ${seconds(playedMs)}. ${over ? `The round ended${at}${won ? ', won by somebody who never looks' : ''}.` : `It was still going${at} when the time was up.`}`;
}

/** Evaluated in the page: a player as a project's own file exports one, with a `report` beside it. */
export const gameBlindPlayer = (name: GameBlindPlayer): string => `(() => {
  const WHO = ${JSON.stringify(name)}, W = ${JSON.stringify(GAME_BLIND_WORDS)}, has = Object.fromEntries(Object.entries(W).map(([key, words]) => [key, new RegExp(words, 'i')]));
  const KEYS = [['D', 'ArrowRight'], ['S', 'ArrowDown'], ['A', 'ArrowLeft'], ['W', 'ArrowUp']], TRIES = ['', 'Enter', '', 'Space', '1', 'E'];
  let menus = 0, playedMs = 0, over = false, screen = '', now = 0, asked = false, tries = 0, tried = -1e9, begun = false, endedAt = -1, sight = '', looked = -1e9, stirred = 0, beat = 0;
  const area = thing => thing.box[2] * thing.box[3], place = (seen, thing) => seen.spot(thing) || thing.at;
  const answer = seen => {
    const step = tries++ % TRIES.length, own = seen.things.filter(thing => !has.avoid.test(thing.text || thing.name) && area(thing) < innerWidth * innerHeight * 0.6);
    let thing = null;
    if (step === 0) thing = own.filter(({ text }) => text && text.length <= 24 && has.go.test(text)).sort((a, b) => (b.press ? 1 : 0) - (a.press ? 1 : 0) || area(b) - area(a))[0];
    if (step === 2) { const cards = own.filter(({ press }) => press).sort((a, b) => area(b) - area(a)); thing = cards[Math.floor(tries / TRIES.length) % (cards.length || 1)]; }
    return thing ? { click: place(seen, thing) } : { press: TRIES[step] || 'Enter' };
  };
  const play = (state, ms, seen) => {
    const passed = ms - now, words = Object.entries(state || {}).filter(([key, value]) => typeof value === 'string' && value && has.screen.test(key)).map(([, value]) => value), is = kind => words.some(word => has[kind].test(word)); now = ms;
    const before = screen; screen = [...new Set(words)].join(', ').slice(0, 80);
    if (begun && is('over')) {
      if (endedAt < 0) endedAt = ms;
      // The page that ends a round comes in slowly. A picture of it says more than its first frame.
      if (ms - endedAt < 1500) return {};
      over = true; return { done: true };
    }
    endedAt = -1;
    if (ms - looked >= 500) { looked = ms; const shown = seen.things.map(({ name, box, text }) => name + Math.round(box[0] / 6) + ',' + Math.round(box[1] / 6) + (text || '')).join('|'); if (shown !== sight) { sight = shown; stirred = ms; } }
    // A game whose state does not say what is on the screen: at first it is a title, and later whatever stands still.
    const asks = is('over') || is('menu') || Object.entries(state || {}).some(([key, value]) => value === true && has.asks.test(key)) || !is('play') && (!begun && tries < 8 || ms - stirred >= 1500);
    if (asks) {
      if (!asked || screen !== before) { menus++; tries = 0; } asked = true;
      if (ms - tried < ${GAME_BLIND_TRY_MS}) return {};
      tried = ms; return answer(seen);
    }
    asked = false; begun = true; playedMs += passed;
    if (WHO === 'onward') return { hold: KEYS[0] };
    if (WHO === 'circles') { const turn = Math.floor(ms / 300) % 8, first = KEYS[turn >> 1]; return { hold: turn % 2 ? [...first, ...KEYS[((turn >> 1) + 1) % 4]] : first }; }
    if (WHO === 'masher') { const next = ['J', '', 'K', 'Space'][beat++ % 4]; return next ? { press: next } : { click: [Math.floor(innerWidth / 2), Math.floor(innerHeight / 2)] }; }
    return {};
  };
  play.report = () => ({ player: WHO, menus, playedMs: Math.round(playedMs), over, screen, atMs: Math.round(now) });
  return play;
})()`;
