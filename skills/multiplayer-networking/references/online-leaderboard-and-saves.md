---
en_name: Online leaderboards and cloud saves
zh_name: 在线排行榜与云存档
---

# Online leaderboards and cloud saves

Part of the `multiplayer-networking` skill for web games (`pixo online add --json` writes `src/openpixo-online.ts`). Players get an automatic anonymous identity (`me.name` / `me.nameZh`)—never prompt for usernames, emails, passwords or free-text chat.

## 1. Graceful offline & playtest wrapper

During `pixo game verify` and `pixo game playtest`, the browser opens without the `pixo online test` emulator URL, so `online.*` throws `OnlineError` with `code === 'emulator-missing'`. Always mirror best scores/progress to `localStorage` and catch `OnlineError` so offline play and automated playtests never crash:

```ts
import { online, OnlineError, type OnlineDoc } from './openpixo-online';

export interface ScorePayload { level: number; coins: number }

export async function submitBestScore(score: number, payload: ScorePayload): Promise<{ rank: number | null; notice: string }> {
  try {
    const prevBest = Number(localStorage.getItem('game:bestScore') ?? '0');
    if (score > prevBest) localStorage.setItem('game:bestScore', String(score));
  } catch { /* storage blocked */ }

  try {
    const mine = await online.get<ScorePayload>('scores');
    if (!mine || mine.score == null || score > mine.score) {
      await online.put('scores', payload, { score });
    }
    const rank = await online.rank('scores');
    return { rank: rank?.rank ?? null, notice: '' };
  } catch (err) {
    if (err instanceof OnlineError) {
      return { rank: null, notice: err.code === 'emulator-missing' ? '' : err.message };
    }
    return { rank: null, notice: '' };
  }
}

export async function fetchLeaderboard(limit = 10): Promise<{ rows: OnlineDoc<ScorePayload>[]; notice: string }> {
  try {
    const rows = await online.top<ScorePayload>('scores', { by: 'score', order: 'desc', limit });
    return { rows, notice: '' };
  } catch (err) {
    return { rows: [], notice: err instanceof OnlineError && err.code !== 'emulator-missing' ? err.message : '' };
  }
}
```

## 2. Cloud save sync (`saves` collection)

Keep progression versioned (`{ v: 1, updatedAtMs, ... }`) under `online.put('saves', saveDoc)` and compare `updatedAtMs` against the local `localStorage` save on boot so a newer offline run is never overwritten by an older cloud copy. Include a `"Delete my online data"` button in Settings wired to `await online.forgetMe()`.

## 3. Seed & test locally

1. `pixo online add --json`
2. Seed 20 realistic entries from stdin:
   `echo '{"level":2,"coins":15}' | "$PIXO_NODE_BIN" "$PIXO_BIN" online seed --collection scores --key main --from - --players 20 --json`
3. Start Vite (`pnpm dev`), wire the emulator URL with `pixo online test --url http://127.0.0.1:5173 --json`, and verify `pixo game verify --steps check,build,run --screenshot --json`.
