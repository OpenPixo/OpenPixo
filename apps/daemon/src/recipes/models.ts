import type { Recipe } from '@openpixo/contracts';
import { referenceLimit } from '../media/style-reference.js';
import { AUDIO_MODELS_BY_KIND, IMAGE_MODELS, MODEL3D_MODELS, VIDEO_MODELS, MEDIA_PROVIDERS, canonicalMediaModelId, type MediaModel } from '../media/models.js';

export class RecipeNoModelError extends Error { readonly code = 'RECIPE_NO_MODEL'; }

/**
 * What a local tool (`isLocalRecipe`) runs on: this computer's own image steps. It is no media
 * provider, so it is in no catalogue or picker; a run records it so history can say so.
 */
export const LOCAL_RECIPE_MODEL: MediaModel = { id: 'local', label: 'This computer', hint: 'Image steps on this computer', provider: 'local', caps: [] };
export function modelsForRecipe(recipe: Recipe): MediaModel[] {
  if (recipe.surface === 'image') return IMAGE_MODELS;
  if (recipe.surface === 'video') return VIDEO_MODELS;
  if (recipe.surface === 'audio') return Object.values(AUDIO_MODELS_BY_KIND).flat();
  if (recipe.surface === 'model3d') return MODEL3D_MODELS;
  return [];
}

/**
 * The hosted models a recipe may fall back to once every own tool is out: paid from
 * the art budget for an agent, or at a price the user confirmed. A recipe with
 * references needs the image edit service. Audio picks the one service that makes
 * its kind (the recipe's required capability decides). 3D starts at the default,
 * medium tier; the other tiers are reached by naming them with `model`. Hosted audio
 * arrives as mp3, which every audio post-processing step reads.
 */
export function hostedRecipeModelIds(recipe: Recipe, hasReferences: boolean): string[] {
  // Background removal is last: only a recipe that requires `remove-bg` can pick it, and nothing else can.
  if (recipe.surface === 'image') return hasReferences ? ['openpixo-image-edit', 'openpixo-remove-bg'] : ['openpixo-image', 'openpixo-image-edit'];
  if (recipe.surface === 'audio') return ['openpixo-sfx', 'openpixo-voice', 'openpixo-music'];
  if (recipe.surface === 'model3d') return hasReferences ? ['openpixo-model3d', 'openpixo-model3d-draft', 'openpixo-model3d-high'] : [];
  // Hosted video is the walk clip alone: it animates one picture, so a recipe without one has none.
  if (recipe.surface === 'video') return hasReferences ? ['openpixo-walk-video'] : [];
  return [];
}

/** The image model the user picked for every agent (`agentImageModel`), and how many pictures this run sends. */
export interface PickedImageModel { id: string; references: number }

/**
 * The model the run names, then the image model the user picked where it fits. Otherwise
 * own tools first, in the recipe's order, then Codex; `hosted` (paid from the art budget)
 * only after all of them, so a recipe never spends credits the user did not pick while a
 * tool that costs nothing extra could make the image. A pick opens no way to spend:
 * `hosted` is empty unless the caller may pay.
 */
export function selectRecipeModel(recipe: Recipe, models: MediaModel[], availableProviders: ReadonlySet<string>, override?: string, hosted: readonly string[] = [], styleImageCount = 0, picked?: PickedImageModel): MediaModel {
  const preferredIds = [...(recipe.models?.recommended ?? []), ...(recipe.models?.fallback ?? [])]
    .filter(id => id !== 'codex-image');
  // A text preset with a game image is now an image edit. Keep all other capability requirements.
  const required = (recipe.models?.requires ?? []).map(cap => styleImageCount && cap === 't2i' ? 'i2i' : cap);
  const fits = (model: MediaModel | undefined): model is MediaModel => !!model
    && (!styleImageCount || referenceLimit(model) >= styleImageCount) && required.every(cap => model.caps.includes(cap));
  const find = (id: string) => models.find(model => model.id === canonicalMediaModelId(id));
  const own = override ? [override] : [...preferredIds,
    ...models.filter(model => model.provider !== 'codex-cli' && availableProviders.has(model.provider)).map(model => model.id),
    'codex-image'];
  const pick = !override && picked && recipe.surface === 'image' ? find(picked.id) : undefined;
  if (pick?.provider === 'openpixo') {
    // Credits are one choice to the user; the recipe's shape decides which service draws.
    const service = hosted.map(find).find(fits);
    if (service) return service;
  } else if (picked && fits(pick) && availableProviders.has(pick.provider)
    && (!picked.references || referenceLimit(pick) >= picked.references)) return pick;
  for (const id of own) {
    const model = find(id);
    // A configured provider must never substitute for hosted eligibility.
    if (fits(model) && model.provider !== 'openpixo' && availableProviders.has(model.provider)) return model;
  }
  for (const id of override ? [override] : hosted) {
    const model = find(id);
    if (fits(model) && hosted.includes(model.id)) return model;
  }
  if (styleImageCount) throw new RecipeNoModelError(`No available image model can take all ${styleImageCount} pictures including the game style. Choose a compatible model, remove a picture or skip the style image for this run (--no-reference).`);
  // Only OpenPixo's hosted service removes backgrounds, so no own tool can stand in for it.
  if (recipe.models?.requires.includes('remove-bg')) throw new RecipeNoModelError('Background removal runs on OpenPixo credits: sign in to use it, or use the free flat-background tool.');
  throw new RecipeNoModelError('No usable model: configure a provider with the required capabilities in Settings → Media providers.');
}
export function configuredRecipeProviders(config: { providers: Record<string, { configured: boolean; baseUrl?: string; available?: boolean; keyless?: boolean }> }, testMode: boolean): Set<string> {
  // Hosted models spend credits. The route supplies them separately for
  // user-confirmed quotes and budgeted agent requests.
  return new Set(MEDIA_PROVIDERS.filter(provider => provider.integrated && provider.id !== 'hyperframes' && provider.id !== 'openpixo'
    && (provider.id === 'stub' ? testMode : provider.id === 'codex-cli' ? config.providers[provider.id]?.available === true : config.providers[provider.id]?.configured
      || (provider.id === 'custom-image' && Boolean(config.providers[provider.id]?.baseUrl))))
    .map(provider => provider.id));
}
