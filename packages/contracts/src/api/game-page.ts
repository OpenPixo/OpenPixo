/**
 * What the page of a running web game and the view that shows it say to each other, as `{ openpixo: … }` over `postMessage`.
 *
 * A game that is played must not start again because the AI saved a file. The page of a game that OpenPixo's own Vite settings
 * run (`apps/daemon/src/game/live-page.ts`) hears of every change to a module it loaded and of every key, so it judges this
 * itself: it takes a newer version when nobody plays, and otherwise says that one waits. Any other page never answers.
 */

/**
 * `waiting`: a newer version is there and somebody plays this one, said again for as long as that is so. `taking`: nobody plays, so the page loads itself again.
 * `stopped`: an error ended the game's drawing, or comes with every picture, so nothing moves any more, or kept it from ever starting (`neverStarted`); `error` says which. `goes-on` takes that back.
 * `loads`: the page is there and its game is not. `shows`: now there is something to see.
 */
export type GamePageNews = 'waiting' | 'taking' | 'stopped' | 'goes-on' | 'loads' | 'shows';
/**
 * `changed`: an agent run was taken in, which `news` answers at once. `asked`: so many ms ago the user last wrote to the AI. Whoever has not touched the game since waits for the new one. `take`: the user has just saved a value and wants to see it now, whoever plays.
 * `hold`: the user draws on a picture of this moment and comes back to it, so nobody touches the game and it is still played. `free` ends that.
 */
export type GamePageWord = 'changed' | 'take' | 'hold' | 'free';
export interface GamePageMessage { openpixo: GamePageNews | GamePageWord; error?: string; neverStarted?: boolean; asked?: number }
