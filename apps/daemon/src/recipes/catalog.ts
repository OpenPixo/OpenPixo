import { readFileSync, readdirSync } from 'node:fs';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  GAME_RECIPES_PROMPT_LIMIT, gameGenreId, gameTemplateMatchesSetup, isLocalRecipe, PluginManifestSchema, resolveLocalizedText,
  type GameArchitecture, type GamePerspective, type GameRecipePromptEntry, type ProjectMetadata, type Recipe, type RecipeDetail, type RecipeSummary,
} from '@openpixo/contracts';

export interface RecipeFilter { surface?: string; category?: string; engine?: string;
  /** Only the Tools page's (工具) tools. */
  tools?: boolean }

/** Provider runs cover the recorded version. Local tool tests exercise the current manifest directly. */
export function recipeEvaluationVerified(evaluation: string, version: string, local: boolean): boolean {
  const status = /^[ \t]*Status:(.*)$/im.exec(evaluation)?.[1]?.trim();
  if (!status) return false;
  if (local && /^passed:\s*local tool\b/i.test(status)) return true;
  const pass = /^(?:passed|verified)\s+\(([^)]+)\)(?=$|[\s.,:;])/i.exec(status);
  return pass?.[1] === version;
}

function readVerification(folder: string, version: string, local: boolean): boolean {
  try { return recipeEvaluationVerified(readFileSync(path.join(folder, 'evals', 'README.md'), 'utf8'), version, local); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[recipes] Cannot read evaluation for ${path.basename(folder)}`);
    return false;
  }
}

/** A local tool's summary fields: free and local, with its one select input as the result's choice. */
function localToolFields(recipe: Recipe): Pick<RecipeSummary, 'local' | 'choice'> {
  const select = recipe.inputs.filter(input => input.name !== 'source' && input.type === 'select' && input.options?.length);
  const field = select.length === 1 ? select[0]! : undefined;
  return { local: true, ...(field ? { choice: { name: field.name, options: field.options!,
    ...(typeof field.default === 'string' ? { default: field.default } : {}),
    ...(field.optionLabels_i18n ? { optionLabels_i18n: field.optionLabels_i18n } : {}) } } : {}) };
}

function parseRecipeManifest(source: string) {
  const manifest = PluginManifestSchema.parse(JSON.parse(source));
  const recipe = manifest.pixo?.recipe;
  return manifest.pixo?.kind === 'recipe' && recipe ? { manifest, recipe } : null;
}

/** BUNDLED_PLUGINS_DIR is already resolved for both source and packaged runtimes. */
export function discoverRecipes(bundledPluginsDir: string): RecipeDetail[] {
  const root = path.join(bundledPluginsDir, 'recipes');
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const recipes: RecipeDetail[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    try {
      const parsed = parseRecipeManifest(readFileSync(path.join(root, entry.name, 'pixo.json'), 'utf8'));
      if (!parsed) continue;
      const { manifest, recipe } = parsed;
      const local = isLocalRecipe(recipe);
      recipes.push({ id: entry.name, title: manifest.title ?? manifest.name, description: manifest.description ?? '',
        version: manifest.version, surface: recipe.surface, category: recipe.category, engines: recipe.engines,
        requires: recipe.models?.requires ?? [], verified: readVerification(path.join(root, entry.name), manifest.version, local),
        ...(recipe.whenToUse ? { whenToUse: recipe.whenToUse } : {}), ...(recipe.dimension ? { dimension: recipe.dimension } : {}),
        ...(recipe.acts ? { acts: recipe.acts } : {}),
        ...(local ? localToolFields(recipe) : {}),
        ...(recipe.inputs.some(input => input.type === 'character-ref' && input.required) ? { needsGame: true } : {}),
        ...(manifest.pixo?.preview?.poster ? { preview: manifest.pixo.preview.poster } : {}), manifest });
    } catch (error) { console.warn(`[recipes] Skipping invalid manifest ${entry.name}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return withToolSteps(recipes);
}

/**
 * Each tool's later steps: the action recipes whose `acts.recipes` names it, by id. A step is
 * reached from its tool, so it is never a tool of its own.
 */
function withToolSteps(recipes: RecipeDetail[]): RecipeDetail[] {
  const plain = (id: string) => id.slice(id.lastIndexOf('/') + 1);
  return recipes.map(recipe => {
    const tool = recipe.manifest.pixo!.recipe!.tool;
    if (!tool) return recipe;
    const steps = recipes.filter(step => step.acts?.recipes?.some(id => plain(id) === recipe.id)).map(step => step.id);
    return { ...recipe, tool: { ...tool, steps } };
  });
}

export function recipeSummaries(recipes: RecipeDetail[], filter: RecipeFilter = {}): RecipeSummary[] {
  return recipes.filter(recipe => (!filter.surface || recipe.surface === filter.surface)
    && (!filter.category || recipe.category === filter.category)
    && (!filter.engine || recipe.engines.includes('any') || recipe.engines.includes(filter.engine))
    && (!filter.tools || Boolean(recipe.tool)))
    .map(({ manifest, ...summary }) => ({ ...summary, verified: summary.verified ?? false,
      title_i18n: manifest.title_i18n, description_i18n: manifest.description_i18n,
      ...(manifest.examples?.length ? { examples: manifest.examples } : {}) }));
}

export type RecipeExamplePicture = 'before' | 'after' | 'cover';
const EXAMPLE_PICTURE = /\.(?:png|jpe?g|webp|gif|avif)$/i;

/** Gallery URLs use directory IDs. Select a real directory exactly as discovery does,
 * then read only its current manifest. Older callers can also use a manifest name. */
async function exampleRecipe(bundledPluginsDir: string, id: string): Promise<Pick<RecipeDetail, 'id' | 'manifest'>> {
  const root = path.join(bundledPluginsDir, 'recipes');
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const folder = entries.find(entry => entry.name === id && entry.isDirectory());
    if (folder) {
      const parsed = parseRecipeManifest(await readFile(path.join(root, folder.name, 'pixo.json'), 'utf8'));
      if (parsed) return { id: folder.name, manifest: parsed.manifest };
    }
  } catch { /* Discovery handles invalid or missing manifests and resolves aliases. */ }
  return findRecipe(discoverRecipes(bundledPluginsDir), id);
}

/**
 * The file of one example picture a recipe's manifest lists, inside that recipe's own
 * folder, or null. Nothing a manifest does not name, and nothing outside the folder, is served.
 */
export async function resolveRecipeExamplePicture(bundledPluginsDir: string, recipeId: string, index: number, which: string): Promise<string | null> {
  const recipe = await exampleRecipe(bundledPluginsDir, recipeId);
  if (which !== 'before' && which !== 'after' && which !== 'cover') return null;
  const relative = Number.isSafeInteger(index) && index >= 0 ? recipe.manifest.examples?.[index]?.[which] : undefined;
  if (!relative || path.isAbsolute(relative) || /^[a-z]:/i.test(relative) || !EXAMPLE_PICTURE.test(relative)) return null;
  try {
    const root = await realpath(path.join(bundledPluginsDir, 'recipes', recipe.id));
    const target = await realpath(path.resolve(root, relative));
    const within = path.relative(root, target);
    if (!within || path.isAbsolute(within) || within === '..' || within.startsWith(`..${path.sep}`)) return null;
    return (await stat(target)).isFile() ? target : null;
  } catch { return null; }
}

export function findRecipe(recipes: RecipeDetail[], id: string): RecipeDetail {
  const recipe = recipes.find(recipe => recipe.id === id || recipe.manifest.name === id);
  if (!recipe) throw new Error(`Recipe not found: ${id}`);
  return recipe;
}

// Local tools and general result actions (a cutout) come after the plain recipes: the agent has
// `pixo asset` for the same steps, and an action needs a result before it is any use.
const promptRank = (recipe: RecipeDetail) => recipe.surface === 'code' ? 3 : recipe.local || recipe.category === 'action' ? 2 : recipe.category === 'plain' ? 1 : 0;
const is3dOnlyPreset = (recipe: RecipeDetail) => recipe.category === '3d' || recipe.id === 'pbr-texture' || recipe.id === 'skybox';

type StarterContext = Pick<ProjectMetadata, 'templateId' | 'gamePlan' | 'gameSetup'>;

// Match the stored setup value, never a word in the pitch or the latest message.
// A kit already owns its loop. These briefs target only the two plain 2D starters.
function starterReferences(project: StarterContext | null | undefined, engine?: string): string[] {
  if (project?.gamePlan?.status !== 'approved' || !project.gameSetup?.genre) return [];
  if (!(engine === 'phaser' && project.templateId === 'phaser3-vite') &&
      !(engine === 'godot' && project.templateId === 'godot4-2d')) return [];
  const setup = project.gameSetup;
  // Tile-based briefs can use an angled grid. Both flat arenas assume top-down movement.
  const tiles = ['top-down-2d', 'isometric-2d'] as const;
  const board = ['ui-2d', 'top-down-2d'] as const;
  const match = (id: string, perspectives: readonly GamePerspective[], architecture: GameArchitecture) =>
    gameTemplateMatchesSetup({ perspectives, architecture }, setup) ? [id] : [];
  switch (gameGenreId(setup.genre)) {
    case 'platformer':
      // One side-scrolling level, optionally with stompable enemies.
      if (setup.architecture?.world) return [];
      return match('starter-platformer', ['side-2d'], {
        combat: setup.architecture?.combat === 'none' ? 'none' : 'active', progression: 'none',
      });
    case 'shooter':
      return match('starter-topdown-shooter', ['top-down-2d'], { world: 'arena', combat: 'active', progression: 'none' });
    case 'survivors':
      return match('starter-survivors', ['top-down-2d'], { world: 'arena', combat: 'auto', progression: 'run-upgrades' });
    case 'roguelike':
      // This grid crawler supports both real-time and turn-based bump attacks.
      return match('starter-roguelike-dungeon', tiles, {
        world: 'dungeon', combat: setup.architecture?.combat === 'active' ? 'active' : 'turn-based', progression: 'none',
      });
    case 'tower-defense':
      return match('starter-tower-defense', tiles, { world: 'board', combat: 'auto', progression: 'run-upgrades' });
    case 'life-sim':
      return match('starter-cozy-farm', tiles, { world: 'board', combat: 'none', progression: 'persistent' });
    case 'deckbuilder':
      return [
        ...match('starter-card-battler', board, { world: 'board', combat: 'turn-based',
          progression: setup.architecture?.progression === 'none' ? 'none' : 'run-upgrades' }),
        ...match('starter-deckbuilder-roguelite', board, { world: 'board', combat: 'none', progression: 'run-upgrades' }),
      ];
    case 'idle':
      return match('starter-idle-incremental', board, { world: 'board', combat: 'none', progression: 'persistent' });
    case 'puzzle':
      return match('starter-match3', board, { world: 'board', combat: 'none', progression: 'none' });
    default: return [];
  }
}

export function gameRecipePromptEntries(bundledPluginsDir: string, engine?: string, locale?: string, project?: StarterContext | null, loopVideo = true): GameRecipePromptEntry[] {
  const twoDimensionalEngine = engine === 'phaser';
  const recipes = discoverRecipes(bundledPluginsDir);
  // Where nothing can loop a clip, a walk's second step cannot run, and its sheet of poses is no animation without it.
  const unusable = loopVideo ? [] : recipes.filter(recipe => recipe.requires.includes('i2v-loop'))
    .flatMap(recipe => [recipe.manifest.name, ...(recipe.acts?.recipes ?? [])]);
  const compatible = recipes
    .filter(recipe => (recipe.engines.includes('any') || recipe.engines.includes(engine ?? 'unknown')) && !unusable.includes(recipe.manifest.name));
  const ids = starterReferences(project, engine);
  const starters = compatible.filter(recipe => recipe.category === 'starter' && recipe.surface === 'code'
    && ids.includes(recipe.id) && recipe.manifest.tags?.includes(`template:${project?.templateId}`));
  return compatible.filter(recipe => recipe.category !== 'starter')
    // Presets first (verified ahead of unverified, 2D ahead of 3D on 2D engines), then plain recipes, then actions/tools, then code.
    .sort((a, b) => promptRank(a) - promptRank(b)
      || Number(Boolean(b.verified)) - Number(Boolean(a.verified))
      || (twoDimensionalEngine ? Number(is3dOnlyPreset(a)) - Number(is3dOnlyPreset(b)) : 0)
      || a.id.localeCompare(b.id))
    .slice(0, GAME_RECIPES_PROMPT_LIMIT - starters.length)
    .concat(starters)
    .map(recipe => ({ id: recipe.manifest.name, title: resolveLocalizedText(recipe.manifest.title_i18n, locale) || recipe.title, surface: recipe.surface, category: recipe.category,
      verified: recipe.verified ?? false }));
}
