import { useCallback, useEffect, useState } from 'react';
import type { GameHudPreset, GameHudPresetsResponse, GameHudText } from '@openpixo/contracts';

import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { gameRequestError, gameRunErrorKey, readGameResponse } from './GameRun.errors';

const address = (projectId: string, what: string) => `/api/projects/${encodeURIComponent(projectId)}/game/hud/${what}`;

export interface FoundHud { projectId: string; hud: GameHudPresetsResponse; reload: () => void }

/** The HUD treatments for this game's engine, and what is in the game of them. Null for an engine without any. Asks again when `refreshKey` changes. */
export function useGameHud(projectId: string, enabled: boolean, refreshKey: string): FoundHud | null {
  const [state, setState] = useState<{ projectId: string; hud: GameHudPresetsResponse } | null>(null), [asked, setAsked] = useState(0);
  const reload = useCallback(() => setAsked(count => count + 1), []);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(address(projectId, 'presets'), { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const hud = await response.json() as GameHudPresetsResponse;
      if (!controller.signal.aborted) setState({ projectId, hud });
    }).catch(() => {}); // The row is extra: without an answer it stays as it was.
    return () => controller.abort();
  }, [projectId, enabled, refreshKey, asked]);
  return state?.projectId === projectId && state.hud.presets?.length ? { ...state, reload } : null;
}

export async function askGameHud<T>(projectId: string, what: 'preview' | 'apply' | 'undo', body: object, signal?: AbortSignal): Promise<T> {
  return readGameResponse<T>(await fetch(address(projectId, what), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...(signal ? { signal } : {}) }));
}

/** What to tell the creator. The daemon's own words are English and meant for an agent, so they go to the console. */
export function hudFailure(cause: unknown, fallback: keyof Dict): keyof Dict {
  const { code, detail } = gameRequestError(cause), known = gameRunErrorKey(code);
  console.warn('HUD treatment:', detail);
  return known === 'gameRun.unknownError' ? fallback : known;
}

/** The presets bring their own two languages. */
export function useHudLanguage(): keyof GameHudText {
  return useI18n().locale === 'zh-CN' ? 'zh' : 'en';
}

export type HudPreset = GameHudPresetsResponse['presets'][number];
export const installedFor = (hud: GameHudPresetsResponse, { part }: Pick<GameHudPreset, 'part'>) => hud.installed.find(one => one.part === part);
