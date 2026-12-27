import { designFileTarget, type GameProjectSetup, type GameProjectSetupResponse } from '@openpixo/contracts';
import { referenceKind } from './design-picks';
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
function firstFreeReferenceIndex(listed: readonly string[]): number {
  let highest = 0;
  // Pictures that came in a folder keep their own names.
  const taken = listed.filter(path => !path.startsWith('references/'));
  for (const path of taken) {
    const match = /^art\/references\/(\d+)-/.exec(path);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return Math.max(highest, taken.length);
}

/**
 * Write pictures and design documents into the project through the ordinary file
 * upload, so they live in the game's own folder. Single pictures are numbered
 * after `taken` (the references the game already lists); documents and folders
 * keep their names under `references/`. The upload never overwrites: a name
 * already on disk moves the file to the next number. Returns the pictures
 * (`paths`) and documents that were written, and what could not be, so the
 * caller can say so.
 */
export async function uploadReferences(
  projectId: string,
  references: readonly WizardReference[],
  taken: readonly string[] = [],
): Promise<{ paths: string[]; documents: string[]; failed: WizardReference[] }> {
  const paths: string[] = [];
  const documents: string[] = [];
  const failed: WizardReference[] = [];
  // Windows holds `Design.md` and `design.md` in one place.
  const used = new Set(taken.map(path => path.toLowerCase()));
  let index = firstFreeReferenceIndex(taken);
  for (const reference of references) {
    let written: string | null = null;
    const document = referenceKind(reference) === 'document';
    const named = document || reference.path !== undefined;
    try {
      for (let attempt = 0; attempt < REFERENCE_NAME_ATTEMPTS && written === null; attempt++) {
        const name = named ? designFileTarget(reference.path ?? reference.file.name, attempt + 1) : referencePath(reference.file, index++);
        if (used.has(name.toLowerCase())) continue;
        const form = new FormData();
        form.append('file', reference.file, reference.file.name);
        form.append('name', name);
        form.append('overwrite', 'false');
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/files`, { method: 'POST', body: form });
        if (response.status === 409) { used.add(name.toLowerCase()); continue; }
        const body = await json<{ file?: { name?: string } }>(response);
        written = body.file?.name ?? name;
      }
    } catch { /* counted as failed below */ }
    if (written === null) { failed.push(reference); continue; }
    used.add(written.toLowerCase());
    (document ? documents : paths).push(written);
  }
  return { paths, documents, failed };
}
