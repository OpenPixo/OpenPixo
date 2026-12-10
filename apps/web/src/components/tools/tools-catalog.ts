import { resolveLocalizedText, type InputField, type Recipe, type RecipeRun, type RecipeSummary, type RecipeToolGroup } from '@openpixo/contracts';
import { localizedRecipeCopy } from '../studio/localization';

/** The Tools page's sections, in the order the page shows them (specs/current/tools-page.md §5). */
export const TOOL_GROUPS: readonly RecipeToolGroup[] = ['animation', 'picture', '3d'];

/** A recipe's folder id, the form a run carries and `/tools/:id` uses. */
export const plainRecipeId = (id: string) => id.slice(id.lastIndexOf('/') + 1);

/** The tools in one section: by their manifest's `order`, then as the catalogue lists them. */
export function toolsInGroup(recipes: readonly RecipeSummary[], group: RecipeToolGroup): RecipeSummary[] {
  const rank = (recipe: RecipeSummary) => recipe.tool?.order ?? Number.MAX_SAFE_INTEGER;
  return recipes.filter(recipe => recipe.tool?.group === group)
    .map((recipe, index) => ({ recipe, index })).sort((a, b) => rank(a.recipe) - rank(b.recipe) || a.index - b.index).map(entry => entry.recipe);
}

/** The tool a `/tools/:id` address names, or null. */
export function findTool(recipes: readonly RecipeSummary[], id: string): RecipeSummary | null {
  return recipes.find(recipe => recipe.tool && plainRecipeId(recipe.id) === plainRecipeId(id)) ?? null;
}

/** A tool's name and line: its own job when the manifest gives one, else the recipe's. */
export function toolCopy(recipe: RecipeSummary, locale: string): { title: string; description: string } {
  const own = localizedRecipeCopy(recipe, locale);
  const tool = recipe.tool;
  return {
    title: tool?.title ? resolveLocalizedText({ en: tool.title, ...tool.title_i18n }, locale) : own.title,
    description: tool?.description ? resolveLocalizedText({ en: tool.description, ...tool.description_i18n }, locale) : own.description,
  };
}

/** Where a tool's starting picture and character go, and which inputs the page sets itself. */
export interface ToolSlots {
  /** The image input the user's picture fills: `picture`, an action's `source`, or the recipe's one required picture. */
  picture: string | null;
  /** The saved-character input a character tool can start from instead. */
  character: string | null;
  /** A required file-name input the page fills from the picture's name. */
  name: string | null;
}

export function toolSlots(recipe: Pick<Recipe, 'inputs' | 'oneOf'>): ToolSlots {
  const character = recipe.inputs.find(field => field.type === 'character-ref')?.name ?? null;
  const grouped = new Set((recipe.oneOf ?? []).flat());
  const picture = recipe.inputs.find(field => field.type === 'image-ref' && grouped.has(field.name))?.name
    ?? recipe.inputs.find(field => field.name === 'source' && field.type === 'image-ref')?.name
    ?? recipe.inputs.find(field => field.type === 'image-ref' && field.required)?.name ?? null;
  const name = recipe.inputs.find(field => field.name === 'name' && field.required)?.name ?? null;
  return { picture, character, name };
}

/** The inputs the form shows: everything the page does not set itself. */
export function toolFormFields(fields: readonly InputField[], slots: ToolSlots): InputField[] {
  const own = new Set([slots.picture, slots.character, slots.name, 'source'].filter(Boolean));
  return fields.filter(field => !own.has(field.name));
}

/**
 * A file name a recipe accepts, from a picture's own name: lowercase letters, digits, underscores.
 * Characters with no ASCII form (`勇者`, `法师`) are not dropped silently: the name then ends in a
 * short hash of the whole name, so two such pictures never share a file name.
 */
export function toolFileName(fileName: string, fallback: string): string {
  const base = fileName.replace(/^.*[\\/]/u, '').replace(/\.[^.]*$/u, '');
  if (/^[a-f0-9]{64}$/u.test(base)) return `picture_${base.slice(0, 8)}`;
  const folded = base.normalize('NFKD').replace(/\p{M}/gu, '');
  const slug = (max: number) => folded.toLowerCase().replace(/[^a-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '').slice(0, max).replace(/_+$/u, '');
  if (!/[^\x00-\x7f]/u.test(folded)) return slug(40) || fallback;
  return `${slug(30) || fallback}_${nameHash(base.normalize('NFC'))}`;
}

/** Eight hex digits from a name (FNV-1a over its UTF-16 code units): short, stable, not secret. */
function nameHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** This tool's runs, its first step's and its later steps', newest first. */
export function toolRuns(runs: readonly RecipeRun[] | null, tool: RecipeSummary): RecipeRun[] {
  const ids = new Set([tool.id, ...(tool.tool?.steps ?? [])].map(plainRecipeId));
  return (runs ?? []).filter(run => ids.has(plainRecipeId(run.recipeId)));
}

/** A step's inputs prefilled from the first step's run where the names match (an attack keeps its description). */
export function stepInputs(fields: readonly InputField[], from: Pick<RecipeRun, 'inputs'> | null): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.name === 'source') continue;
    const carried = from?.inputs[field.name];
    if (carried !== undefined && carried !== '') values[field.name] = carried;
    else if (field.default !== undefined) values[field.name] = field.default;
  }
  return values;
}
