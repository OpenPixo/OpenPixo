// The one way this window saves settings to the daemon (`/api/app-config`, shared
// with `pixo config`). The agents' API keys and the usage choice are only there, so:
//
// - a save sends the settings that changed, never the ones that did not;
// - nothing is sent until the daemon's settings were read once;
// - a change the daemon cannot take yet is kept and tried again, and the user is told.
import { useSyncExternalStore } from 'react';
import { appConfigWriteChanges, type AppConfigPrefs } from '@openpixo/contracts';
import type { AppConfig } from '../types';
import { appConfigPrefsFor, DEFAULT_CONFIG, fetchDaemonConfig, rebaseEdits } from './config';

/**
 * The settings to change. A setting left out is not touched; null, or an empty map or
 * list, clears it. A function gets what the daemon holds at that moment, so changing one
 * entry of a map keeps the entries this window does not know.
 */
export type SettingsPatch = {
  [Key in keyof AppConfigPrefs]?: AppConfigPrefs[Key] | ((held: AppConfigPrefs[Key]) => AppConfigPrefs[Key]);
};

/** `waiting`: not saved yet, kept and tried again. `failed`: not saved, and given up. */
export type SaveResult = 'saved' | 'waiting' | 'failed';

/** What the user is told: settings unread, a change waiting, or a change the daemon refused. */
export type SettingsTrouble = 'unread' | 'unsaved' | 'refused';

interface Change {
  patch: SettingsPatch;
  retry: boolean;
  settle: (result: SaveResult) => void;
}

const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 30_000;
/** A daemon that is back this soon is not worth a word to the user. */
const TELL_AFTER_MS = 900;

/** Not saved yet, oldest first, including the ones being sent. */
let changes: Change[] = [];
let sending = false;
let settingsRead = false;
/** Counts saves, so a read can tell that it is older than one. */
let saves = 0;
let failingSince: number | null = null;
let wait: { over: Promise<void>; end: () => void } | null = null;
let trouble: SettingsTrouble | null = null;
const listeners = new Set<() => void>();

function tell(next: SettingsTrouble | null): void {
  if (next === trouble) return;
  trouble = next;
  for (const listener of [...listeners]) listener();
}

function failed(): void {
  failingSince ??= Date.now();
  if (Date.now() - failingSince >= TELL_AFTER_MS) tell(settingsRead ? 'unsaved' : 'unread');
}

function worked(): void {
  failingSince = null;
  tell(null);
}

/** The pause before the next try: a second at first, longer the longer it fails. A new change ends it. */
function nextTry(): Promise<void> {
  if (!wait) {
    const failingFor = failingSince === null ? 0 : Date.now() - failingSince;
    let end!: () => void;
    const over = new Promise<void>((resolve) => { end = resolve; });
    const timer = setTimeout(() => end(), Math.min(LONGEST_RETRY_MS, Math.max(FIRST_RETRY_MS, failingFor)));
    wait = { over, end: () => { clearTimeout(timer); end(); } };
    void over.then(() => { wait = null; });
  }
  return wait.over;
}

function withPatch(held: AppConfigPrefs, patch: SettingsPatch): AppConfigPrefs {
  const next: Record<string, unknown> = { ...held };
  for (const [key, value] of Object.entries(patch) as [string, unknown][]) {
    if (value !== undefined) next[key] = typeof value === 'function' ? value(next[key]) : value;
  }
  return next as AppConfigPrefs;
}

async function write(batch: readonly Change[]): Promise<'saved' | 'refused' | 'unreachable'> {
  let held: AppConfigPrefs | null = {};
  if (!settingsRead || batch.some(({ patch }) => Object.values(patch).some((value) => typeof value === 'function'))) {
    held = await fetchDaemonConfig();
    if (!held) return 'unreachable';
    settingsRead = true;
  }
  const next = batch.reduce((config, { patch }) => withPatch(config, patch), held) as Record<string, unknown>;
  const changed = new Set(batch.flatMap(({ patch }) => Object.keys(patch)));
  try {
    const response = await fetch('/api/app-config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries([...changed].map((key) => [key, next[key] ?? null]))),
    });
    // Outside the desktop app a save asks the user, who can say no. Do not ask again.
    if (!response.ok) return response.status < 500 ? 'refused' : 'unreachable';
  } catch {
    return 'unreachable';
  }
  saves += 1;
  return 'saved';
}

/** Changes that wait go together; one that must not be tried again goes alone. */
function nextBatch(): Change[] {
  const end = changes.findIndex((change) => !change.retry);
  if (end === 0) return changes.slice(0, 1);
  return end < 0 ? [...changes] : changes.slice(0, end);
}

async function send(): Promise<void> {
  if (sending) return;
  sending = true;
  while (changes.length > 0) {
    const batch = nextBatch();
    const outcome = await write(batch);
    const done = outcome === 'unreachable' ? changes.filter((change) => !change.retry) : batch;
    changes = changes.filter((change) => !done.includes(change));
    for (const change of done) change.settle(outcome === 'saved' ? 'saved' : 'failed');
    if (outcome === 'unreachable') {
      if (changes.length === 0) break;
      for (const change of changes) change.settle('waiting');
      failed();
      await nextTry();
    } else {
      worked();
      // A change that is not kept has a caller that says so itself.
      if (outcome === 'refused' && batch.some((change) => change.retry)) tell('refused');
    }
  }
  sending = false;
}

/**
 * Saves `patch` and says how it went. A change the daemon cannot take yet is kept and
 * tried again; `retry: false` is for a caller that takes the change back instead.
 */
export function updateSettings(patch: SettingsPatch, { retry = true }: { retry?: boolean } = {}): Promise<SaveResult> {
  if (Object.values(patch).every((value) => value === undefined)) return Promise.resolve('saved');
  return new Promise((settle) => {
    changes.push({ patch, retry, settle });
    wait?.end();
    void send();
  });
}

/** What the daemon holds, with the changes that still wait on top. Null: it did not answer. */
export async function readSettings(): Promise<AppConfigPrefs | null> {
  let held: AppConfigPrefs | null;
  let savesBefore: number;
  do {
    savesBefore = saves;
    held = await fetchDaemonConfig();
  } while (held && saves !== savesBefore);
  if (!held) return null;
  settingsRead = true;
  // It answers again, so what waits need not wait longer.
  wait?.end();
  return changes.filter((change) => change.retry).reduce((config, { patch }) => withPatch(config, patch), held);
}

/** `readSettings`, again and again until the daemon answers. Null: `signal` ended it. */
export async function loadSettings(signal: AbortSignal): Promise<AppConfigPrefs | null> {
  while (!signal.aborted) {
    const held = await readSettings();
    if (signal.aborted) return null;
    if (held) {
      worked();
      return held;
    }
    failed();
    await nextTry();
  }
  return null;
}

/** Tries again now, for someone who does not want to wait. */
export function retrySettings(): void {
  wait?.end();
}

export function settingsTrouble(): SettingsTrouble | null {
  return trouble;
}

export function useSettingsTrouble(): SettingsTrouble | null {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    settingsTrouble,
    () => null,
  );
}

/** Closes the message about a refused change. The other two end when the daemon answers. */
export function dismissRefusedSettings(): void {
  if (trouble === 'refused') tell(null);
}

/** Whether a change still waits for the daemon. */
export function hasUnsavedSettings(): boolean {
  return changes.length > 0;
}

const PRIVACY_SETTINGS = ['installationId', 'telemetry', 'privacyDecisionAt'] as const;

/** Settings that hold several choices, and how many levels down each choice is. */
const CHOICE_LEVELS: { [Key in keyof AppConfigPrefs]?: number } = {
  agentModels: 1,
  agentApprovalModes: 1,
  agentCliEnv: 2,
  agentCliEnvIntent: 1,
  gameEnginePaths: 1,
  disabledSkills: 1,
};

/**
 * The daemon settings that differ between two versions of this window's config. The parts
 * of a privacy choice belong together, so if one differs all are sent. Onboarding is only
 * ever finished this way: to start it again, ask for `onboardingCompleted: false`.
 */
export function settingsChanges(before: AppConfig, after: AppConfig): SettingsPatch {
  const from: Record<string, unknown> = { ...appConfigPrefsFor(before) };
  const to: Record<string, unknown> = { ...appConfigPrefsFor(after) };
  const changed = new Set(Object.keys(to).filter((key) => appConfigWriteChanges({ [key]: to[key] ?? null }, from)));
  if (PRIVACY_SETTINGS.some((key) => changed.has(key))) for (const key of PRIVACY_SETTINGS) changed.add(key);
  return Object.fromEntries([...changed].map((key) => {
    const levels = CHOICE_LEVELS[key as keyof AppConfigPrefs];
    return [key, levels ? (held: unknown) => rebaseEdits(from[key], to[key], held, levels) : to[key] ?? null];
  })) as SettingsPatch;
}

/**
 * What this window has and the daemon does not, for the first read: older versions kept it
 * only here. A default is not something it has; nobody chose it.
 */
export function settingsToHandOver(config: AppConfig, held: AppConfigPrefs): SettingsPatch {
  const defaults = appConfigPrefsFor(DEFAULT_CONFIG);
  return Object.fromEntries(Object.entries(appConfigPrefsFor(config))
    .filter(([key, value]) => [held, defaults].every((known) => appConfigWriteChanges({ [key]: value }, known))));
}

/** Test seam: a window that has read and changed nothing. */
export function resetSettingsStoreForTests(): void {
  wait?.end();
  changes = [];
  sending = false;
  settingsRead = false;
  saves = 0;
  failingSince = null;
  trouble = null;
}
