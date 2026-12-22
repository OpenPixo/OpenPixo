import { useEffect, useState } from 'react';
import { createEntry, type CacheEntry } from '../../state/read-cache';
import type {
  ArtStyle, CharacterCard, EngineProfile, EngineProfileResponse, GetMediaCapabilitiesResponse, OpenPixoGenerationServicesResponse,
  ProjectAsset, ProjectDetailResponse, RecipeDetail, RecipeListResponse,
} from '@openpixo/contracts';
import type { Locale } from '../../i18n';
import { fetchCloudMediaServices } from '../../providers/openpixo-cloud-media';
import { listProjectAssets } from '../../providers/project-assets';
import { getStudioRecipe, listStudioCharacters, listStudioRecipes } from '../../providers/studio';
import { listArtStyles } from '../../providers/styles';
import { getStudioMediaCapabilities } from './media-capabilities';

export { useCacheEntry, type CacheEntry, type CacheState } from '../../state/read-cache';

const PROJECTS_KEPT = 12;

export interface StudioProjectFacts {
  profile: EngineProfile | null;
  templateId?: string;
  assets: ProjectAsset[];
  engineFailed: boolean;
}

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Managed (non-imported) projects have no engine folder to inspect; the daemon
 * answers 400 for them. That means "no engine yet", not a failed read, so it
 * must not surface as a retryable error.
 */
async function readEngine(url: string, signal: AbortSignal): Promise<EngineProfileResponse | null> {
  const response = await fetch(url, { signal });
  if (response.status === 400) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function loadProjectFacts(projectId: string, signal: AbortSignal, previous: StudioProjectFacts | null): Promise<StudioProjectFacts> {
  const base = `/api/projects/${encodeURIComponent(projectId)}`;
  const [engine, project, images] = await Promise.allSettled([
    readEngine(`${base}/engine`, signal),
    read<ProjectDetailResponse>(base, signal),
    listProjectAssets(projectId, { limit: 48 }, signal),
  ]);
  const profile = engine.status === 'fulfilled' ? engine.value?.profile ?? null : previous?.profile ?? null;
  return {
    profile,
    templateId: project.status === 'fulfilled' ? project.value.project?.metadata?.templateId : previous?.templateId,
    assets: images.status === 'fulfilled' ? images.value.assets : previous?.assets ?? [],
    // A refresh that fails keeps the engine already known; only "never known" is worth saying.
    engineFailed: engine.status === 'rejected' && !profile,
  };
}

function createStore() {
  return {
    recipes: createEntry<RecipeListResponse>(signal => listStudioRecipes(signal), 30_000),
    styles: new Map<Locale, CacheEntry<ArtStyle[]>>(),
    media: createEntry<GetMediaCapabilitiesResponse>(signal => getStudioMediaCapabilities(signal)),
    services: createEntry<OpenPixoGenerationServicesResponse>(signal => fetchCloudMediaServices(signal)),
    details: new Map<string, CacheEntry<RecipeDetail>>(),
    projects: new Map<string, { facts: CacheEntry<StudioProjectFacts>; characters: CacheEntry<CharacterCard[]> }>(),
  };
}

let store = createStore();

export const studioRecipes = () => store.recipes;
export const studioMedia = () => store.media;
export const studioServices = () => store.services;

/** Only the installed catalogue is shared. The current game's reference stays with its view. */
export function studioStyles(locale: Locale): CacheEntry<ArtStyle[]> {
  let entry = store.styles.get(locale);
  if (!entry) {
    entry = createEntry(signal => listArtStyles(signal, locale), 30_000);
    store.styles.set(locale, entry);
  }
  return entry;
}

export function studioRecipeDetail(recipeId: string): CacheEntry<RecipeDetail> {
  let entry = store.details.get(recipeId);
  if (!entry) {
    entry = createEntry<RecipeDetail>(signal => getStudioRecipe(recipeId, signal));
    store.details.set(recipeId, entry);
  }
  return entry;
}

function projectEntries(projectId: string) {
  let entries = store.projects.get(projectId);
  if (entries) {
    // Most recently used last, so the oldest project is the one dropped.
    store.projects.delete(projectId);
  } else {
    entries = {
      facts: createEntry<StudioProjectFacts>((signal, previous) => loadProjectFacts(projectId, signal, previous)),
      characters: createEntry<CharacterCard[]>(signal => listStudioCharacters(projectId, signal)),
    };
  }
  store.projects.set(projectId, entries);
  if (store.projects.size > PROJECTS_KEPT) {
    const oldest = store.projects.keys().next().value;
    if (oldest !== undefined) store.projects.delete(oldest);
  }
  return entries;
}

export const studioProjectFacts = (projectId: string) => projectEntries(projectId).facts;
export const studioCharacters = (projectId: string) => projectEntries(projectId).characters;

/** True once `active` has held for `ms`: a read only earns a loading line when it is actually slow. */
export function useDelayedFlag(active: boolean, ms = 300): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) { setElapsed(false); return; }
    const timer = setTimeout(() => setElapsed(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && elapsed;
}

/** Test seam: forget every cached read between cases. */
export function resetStudioCacheForTests() {
  store = createStore();
}
