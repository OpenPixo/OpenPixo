import type { GameProjectSetup, GameProjectSetupResponse } from '@openpixo/contracts';
import { referencePath, type WizardReference } from './wizard-state';

/** Same endpoint as `pixo project game-setup`. */
const endpoint = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/game-setup`;

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? `HTTP ${response.status}`);
  return body as T;
}

export async function fetchGameSetup(projectId: string, signal?: AbortSignal): Promise<GameProjectSetupResponse> {
  return json(await fetch(endpoint(projectId), { signal, headers: { Accept: 'application/json' } }));
}

export async function saveGameSetup(projectId: string, setup: GameProjectSetup | null): Promise<GameProjectSetupResponse> {
  return json(await fetch(endpoint(projectId), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setup }),
  }));
}

/** How many numbers one picture tries before it counts as failed. */
const REFERENCE_NAME_ATTEMPTS = 50;

/** The number after every `NN-` reference the game already lists, and never below their count. */
function firstFreeReferenceIndex(taken: readonly string[]): number {
  let highest = 0;
  for (const path of taken) {
    const match = /^art\/references\/(\d+)-/.exec(path);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return Math.max(highest, taken.length);
}

/**
 * Write reference images into the project through the ordinary file upload,
 * so they live in the game's own folder. Names continue after `taken` (the
 * references the game already lists), and the upload never overwrites: a name
 * already on disk moves the picture to the next number. Returns the paths that
 * were written and the pictures that could not be, so the caller can say so.
 */
export async function uploadReferences(
  projectId: string,
  references: readonly WizardReference[],
  taken: readonly string[] = [],
): Promise<{ paths: string[]; failed: WizardReference[] }> {
  const paths: string[] = [];
  const failed: WizardReference[] = [];
  const used = new Set(taken);
  let index = firstFreeReferenceIndex(taken);
  for (const reference of references) {
    let written: string | null = null;
    try {
      for (let attempt = 0; attempt < REFERENCE_NAME_ATTEMPTS && written === null; attempt++) {
        const name = referencePath(reference.file, index++);
        if (used.has(name)) continue;
        const form = new FormData();
        form.append('file', reference.file, reference.file.name);
        form.append('name', name);
        form.append('overwrite', 'false');
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/files`, { method: 'POST', body: form });
        if (response.status === 409) { used.add(name); continue; }
        const body = await json<{ file?: { name?: string } }>(response);
        written = body.file?.name ?? name;
      }
    } catch { /* counted as failed below */ }
    if (written === null) { failed.push(reference); continue; }
    used.add(written);
    paths.push(written);
  }
  return { paths, failed };
}
