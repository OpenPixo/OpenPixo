import { z } from 'zod';
import { PANEL_ASSET_OP_NAMES } from '../api/asset-ops.js';

// `pixo.json` schema (v1). Mirrors docs/schemas/openpixo.plugin.v1.json
// with one addition: this Zod schema is permissive on the top level so adapter
// outputs (synthesized PluginManifest from SKILL.md frontmatter or claude
// plugin.json) parse cleanly without losing forward-compatible fields.

export const OPENPIXO_PLUGIN_SPEC_VERSION = '1.0.0';

export const OpenPixoSpecVersionSchema = z.string().min(1);

export const ReferenceSchema = z.object({
  ref:  z.string().optional(),
  path: z.string().optional(),
}).passthrough();

export const RefPathSchema = z.object({
  path: z.string().min(1),
}).passthrough();

export const McpServerSpecSchema = z.object({
  name:    z.string().min(1),
  command: z.string().optional(),
  args:    z.array(z.string()).optional(),
  env:     z.record(z.string()).optional(),
  url:     z.string().optional(),
}).passthrough();

export type McpServerSpec = z.infer<typeof McpServerSpecSchema>;

export const LocalizedTextSchema = z.record(z.string()).refine(
  (value) => Object.keys(value).length > 0,
  { message: 'Localized text must include at least one locale.' },
);

export type LocalizedText = string | z.infer<typeof LocalizedTextSchema>;

export const InputFieldSchema = z.object({
  name:        z.string().min(1),
  label:       z.string().optional(),
  label_i18n:  LocalizedTextSchema.optional(),
  type:        z.enum(['string', 'text', 'select', 'number', 'boolean', 'file', 'image-ref', 'asset-ref', 'character-ref', 'aspect', 'count']).optional(),
  required:    z.boolean().optional(),
  options:     z.array(z.string()).optional(),
  /** What each option reads as, by locale then option value. The recipe still receives the value from `options`. */
  optionLabels_i18n: z.record(z.record(z.string())).optional(),
  placeholder: z.string().optional(),
  placeholder_i18n: LocalizedTextSchema.optional(),
  default:     z.unknown().optional(),
  /** Prefill for a free-text field, by locale. The recipe receives what the box holds; `default` still serves the CLI and API. */
  default_i18n: LocalizedTextSchema.optional(),
}).passthrough();

export type InputField = z.infer<typeof InputFieldSchema>;

/** Translation changes what a form reads as, never which values a recipe can receive. */
function validateRecipeInputTranslations(input: InputField, report: (message: string) => void): void {
  for (const labels of Object.values(input.optionLabels_i18n ?? {})) {
    for (const value of Object.keys(labels)) {
      if (!input.options?.includes(value)) report(`Input ${input.name} translates an option it does not have: ${value}`);
    }
  }
  const freeText = input.type === undefined || input.type === 'string' || input.type === 'text';
  if (input.default_i18n && (!freeText || typeof input.default !== 'string')) {
    report(`Input ${input.name} has default_i18n, which only a free-text field with a default can use`);
  }
}

export const RecipeSurfaceSchema = z.enum(['image', 'audio', 'video', 'model3d', 'code']);
export type RecipeSurface = z.infer<typeof RecipeSurfaceSchema>;
export const RecipeCheckSchema = z.object({
  check: z.enum(['has-alpha', 'icon-cell', 'dimensions', 'grid-divisible', 'seamless', 'loudness-range', 'duration-range']),
  params: z.record(z.unknown()).optional(),
});

/** Portable relative paths, including before template substitution. */
export function isRecipeRelativePath(value: string): boolean {
  return value.length > 0 && !value.includes('..') && !/^(?:[\\/]|[a-z]:)/i.test(value)
    && !/[\x00-\x1f:]/.test(value.replace(/\{\{[^{}]+\}\}/g, ''));
}

/** What a recipe's art is for: a 2D game, a 3D game, or both. */
export const RecipeDimensionSchema = z.enum(['2d', '3d']);
export type RecipeDimension = z.infer<typeof RecipeDimensionSchema>;
/** The kinds of result an action recipe takes as its `source`. */
export const RecipeActsOnSchema = z.enum(['image', 'audio', 'model3d']);
/** The clip sizes a video recipe can ask for, by frame height. */
export const RecipeVideoResolutionSchema = z.enum(['480p', '768p', '1080p']);
export type RecipeVideoResolution = z.infer<typeof RecipeVideoResolutionSchema>;
/** The Tools page's (工具) sections: what a tool does to the picture it starts from. */
export const RecipeToolGroupSchema = z.enum(['animation', 'picture', '3d']);
export type RecipeToolGroup = z.infer<typeof RecipeToolGroupSchema>;

export const RecipeSchema = z.object({
  surface: RecipeSurfaceSchema,
  category: z.string().min(1),
  engines: z.array(z.string().min(1)).default(['any']),
  /** One English line the agent reads to decide when this recipe fits. */
  whenToUse: z.string().min(1).max(240).optional(),
  /** Absent means the art suits either kind of game. */
  dimension: z.array(RecipeDimensionSchema).min(1).optional(),
  /**
   * Set on an action recipe: it makes something from one result of these kinds, passed as its
   * `source` input. `recipes` narrows it to results those recipes made, for an action that only
   * makes sense on one kind of picture (a walk only animates a walk sheet).
   */
  acts: z.object({ on: z.array(RecipeActsOnSchema).min(1), recipes: z.array(z.string().min(1)).min(1).optional() }).optional(),
  /**
   * Set on a recipe that starts from a picture the user already has: it is a tool on the Tools
   * page (工具) instead of a preset on 生成 (specs/current/tools-page.md). Its later steps are
   * the action recipes whose `acts.recipes` names it.
   */
  tool: z.object({
    group: RecipeToolGroupSchema,
    /** Where its card sits in its section, lowest first; tools without one follow, in catalogue order. */
    order: z.number().int().min(0).max(999).optional(),
    /** The job the tool does, for its card, when the recipe's own title names only its first step. */
    title: z.string().min(1).max(80).optional(),
    title_i18n: z.record(z.string().min(1).max(80)).optional(),
    description: z.string().min(1).max(240).optional(),
    description_i18n: z.record(z.string().min(1).max(240)).optional(),
  }).optional(),
  /** Groups of optional inputs of which exactly one must be given (a saved character or a picture). */
  oneOf: z.array(z.array(z.string().min(1)).min(2)).optional(),
  inputs: z.array(InputFieldSchema).default([]),
  prompt: z.string().min(1).optional(),
  negative: z.string().optional(),
  models: z.object({
    requires: z.array(z.string()).default([]),
    recommended: z.array(z.string()).default([]),
    fallback: z.array(z.string()).default([]),
  }).optional(),
  generation: z.object({
    count: z.object({ default: z.number().int().min(1).max(32), max: z.number().int().min(1).max(32) })
      .refine(value => value.default <= value.max, 'Default count exceeds max'),
    aspect: z.string().optional(),
    /**
     * Ask the image model for a transparent background. A model that cannot
     * return alpha paints a key colour chosen away from the prompt's colours,
     * and the host keys it out with a soft edge, so no remove-bg step is needed.
     */
    background: z.enum(['transparent']).optional(),
    /**
     * A video recipe's clip, fixed by the recipe: its length in seconds, its size, and whether
     * the reference image is also the last frame so the clip loops back to where it started.
     */
    video: z.object({
      duration: z.number().positive().max(30),
      resolution: RecipeVideoResolutionSchema.optional(),
      loop: z.boolean().optional(),
    }).optional(),
  }).optional(),
  /**
   * `keep: false` passes a step's files on to the next step without staging them, so a
   * result does not carry every intermediate frame into the game when it is saved.
   */
  postprocess: z.array(z.object({ op: z.enum(PANEL_ASSET_OP_NAMES), params: z.record(z.unknown()).optional(), optional: z.boolean().optional(), keep: z.boolean().optional() })).optional(),
  checks: z.array(RecipeCheckSchema).optional(),
  output: z.object({
    dir: z.string().refine(isRecipeRelativePath, 'output.dir must be relative and contain no ..'),
    name: z.string().min(1),
  }).optional(),
}).superRefine((recipe, ctx) => {
  if (recipe.surface === 'code') {
    if (recipe.prompt || recipe.models || recipe.postprocess) ctx.addIssue({ code: 'custom', message: 'Code recipes use pixo.useCase.query and pixo.context.skills' });
  } else if (isLocalRecipe(recipe)) {
    if (!recipe.postprocess?.length || !recipe.output) ctx.addIssue({ code: 'custom', message: 'A local tool needs postprocess steps and an output' });
    if (recipe.surface !== 'image' || recipe.generation) ctx.addIssue({ code: 'custom', message: 'A local tool is an image recipe with no generation settings' });
  } else if (!recipe.prompt || !recipe.models || !recipe.output) {
    ctx.addIssue({ code: 'custom', message: 'Media recipes require prompt, models, and output' });
  }
  if (recipe.acts && !recipe.inputs.some(input => input.name === 'source' && input.required && (input.type === 'asset-ref' || input.type === 'image-ref'))) {
    ctx.addIssue({ code: 'custom', message: 'An action recipe takes its result as a required `source` asset-ref or image-ref input' });
  }
  if (recipe.generation?.video && recipe.surface !== 'video') {
    ctx.addIssue({ code: 'custom', message: 'Only a video recipe sets generation.video' });
  }
  const names = recipe.inputs.map(input => input.name);
  if (new Set(names).size !== names.length || names.some(name => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name))) {
    ctx.addIssue({ code: 'custom', message: 'Recipe input names must be unique bare names' });
  }
  const grouped = new Set<string>();
  for (const group of recipe.oneOf ?? []) {
    for (const name of group) {
      const input = recipe.inputs.find(field => field.name === name);
      if (!input) ctx.addIssue({ code: 'custom', message: `oneOf names an input the recipe does not have: ${name}` });
      else if (input.required) ctx.addIssue({ code: 'custom', message: `An input in oneOf cannot be required: ${name}` });
      if (grouped.has(name)) ctx.addIssue({ code: 'custom', message: `An input is in more than one oneOf group: ${name}` });
      grouped.add(name);
    }
  }
  const icons = recipe.checks?.filter(check => check.check === 'icon-cell');
  if (icons?.length) {
    // A slice emits a manifest and many frames. The following image steps must
    // preserve their order and return one result per frame for the cell labels.
    const steps = recipe.postprocess ?? [];
    const slice = steps.findIndex(step => step.op === 'slice');
    const frames = steps.slice(slice + 1);
    if (icons.length !== 1 || typeof icons[0]?.params?.items !== 'string' || recipe.surface !== 'image'
      || slice < 0 || steps[slice]?.optional || typeof steps[slice]?.params?.grid !== 'string'
      || !frames.length || frames.at(-1)?.keep === false || frames.some(step => step.optional
        || !(['resize', 'trim', 'remove-bg', 'pixelate'].includes(step.op) || (step.op === 'palette' && step.params?.apply === true)))) {
      ctx.addIssue({ code: 'custom', message: 'An icon-cell check needs an item list and a grid slice followed by one output image per cell' });
    }
  }
  if (recipe.tool && recipe.surface === 'code') ctx.addIssue({ code: 'custom', message: 'A code recipe cannot be a tool' });
  for (const input of recipe.inputs) validateRecipeInputTranslations(input, message => ctx.addIssue({ code: 'custom', message }));
  validateRecipeTemplateVariables(recipe, recipe, message => ctx.addIssue({ code: 'custom', message }));
});
export type Recipe = z.infer<typeof RecipeSchema>;

/** Only recipes that draw new pictures can use the game's visual style. */
export function canUseGameStyleReference(recipe: Recipe): boolean {
  return recipe.surface === 'image' && !isLocalRecipe(recipe) && !recipe.models?.requires.includes('remove-bg');
}

/**
 * A local tool: an action recipe with no prompt and no models. Its `source` picture goes
 * straight into its post-processing on this computer, so it makes one result, costs nothing
 * and never needs a quote (specs/current/asset-generator.md §7, "Local actions").
 */
export function isLocalRecipe(recipe: Pick<Recipe, 'acts' | 'prompt' | 'models'>): boolean {
  return Boolean(recipe.acts) && !recipe.prompt && !recipe.models;
}

/**
 * Whether an action recipe's `acts.recipes` lets it act on a result of this recipe. Results carry
 * the recipe's folder id (`sprite-walk-sheet-8dir`); manifests name it in full
 * (`openpixo/sprite-walk-sheet-8dir`); either form matches the other. No list allows any result.
 */
export function recipeActsOnResultOf(acts: Recipe['acts'], recipeId: string): boolean {
  if (!acts?.recipes) return true;
  const plain = (id: string) => id.slice(id.lastIndexOf('/') + 1);
  return acts.recipes.some(id => plain(id) === plain(recipeId));
}

/** Substitution only: no property traversal beyond the documented host variables. */
export function validateRecipeTemplateVariables(
  value: unknown, recipe: { inputs: InputField[] }, report: (message: string) => void,
): void {
  const allowed = new Set(recipe.inputs.map(input => input.name));
  for (const name of ['id', 'assetRoot', 'spriteRoot', 'textureRoot', 'uiRoot', 'audioRoot', 'modelRoot']) allowed.add(`engine.${name}`);
  if (recipe.inputs.some(input => input.type === 'character-ref')) {
    for (const name of ['slug', 'name', 'description', 'style']) allowed.add(`character.${name}`);
  }
  function visit(item: unknown): void {
    if (typeof item === 'string') {
      for (const match of item.matchAll(/\{\{([^{}]*)\}\}/g)) if (!allowed.has(match[1]!)) report(`Unknown template variable: ${match[1]}`);
    } else if (Array.isArray(item)) item.forEach(visit);
    else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  }
  visit(value);
}

/** Portable starter prompts; keep this wire shape identical for skills, recipes and styles. */
export const PluginExampleSchema = z.object({
  title: z.string(),
  title_i18n: z.object({ 'zh-CN': z.string() }).strict().optional(),
  prompt: z.string(),
  prompt_i18n: z.object({ 'zh-CN': z.string() }).strict().optional(),
  /**
   * Recipes only: the form values this example fills in besides the prompt, and its
   * pictures, relative to the plugin folder. `after` is what the recipe made; `before` the
   * picture it started from, if any; `cover` stands in for a result with no picture (audio),
   * or is a tool's finished result when its first step's `after` is only a sheet on the way there.
   */
  inputs: z.record(z.unknown()).optional(),
  before: z.string().refine(isRecipeRelativePath, 'Example pictures must be relative with no ..').optional(),
  after: z.string().refine(isRecipeRelativePath, 'Example pictures must be relative with no ..').optional(),
  cover: z.string().refine(isRecipeRelativePath, 'Example pictures must be relative with no ..').optional(),
}).strict();
export type PluginExample = z.infer<typeof PluginExampleSchema>;

export const ArtStyleConstraintsSchema = z.object({
  pixelSize: z.number().int().positive().optional(),
  colorCount: z.number().int().min(1).max(256).optional(),
  outline: z.string().optional(),
  background: z.enum(['transparent', 'scene']).optional(),
  recommendedResolution: z.string().optional(),
}).strict();
export type ArtStyleConstraints = z.infer<typeof ArtStyleConstraintsSchema>;

/** Style data is independent from its plugin's title, description and distribution metadata. */
export const ArtStyleSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  dimension: z.array(z.enum(['2d', '3d'])).min(1),
  medium: z.array(z.string().min(1)).min(1),
  prompt: z.string().min(1),
  negativePrompt: z.string(),
  palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).optional(),
  constraints: ArtStyleConstraintsSchema.optional(),
  previews: z.array(z.string().refine(isRecipeRelativePath, 'Preview must be relative and contain no ..')),
}).strict();
export type ArtStyleDefinition = z.infer<typeof ArtStyleSchema>;

export function resolveLocalizedText(
  value: LocalizedText | undefined,
  locale?: string,
  fallbackLocale = 'en',
): string {
  if (!value) return '';
  if (typeof value === 'string') return value;

  const candidates = [
    locale,
    locale?.split('-')[0],
    fallbackLocale,
    fallbackLocale.split('-')[0],
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    const resolved = value[candidate];
    if (typeof resolved === 'string' && resolved.length > 0) return resolved;
  }

  return Object.values(value).find((text) => text.length > 0) ?? '';
}

export const PipelineStageSchema = z.object({
  id:        z.string().min(1),
  atoms:     z.array(z.string()),
  repeat:    z.boolean().optional(),
  until:     z.string().optional(),
  onFailure: z.enum(['abort', 'skip', 'retry']).optional(),
}).passthrough();

export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const PluginPipelineSchema = z.object({
  stages: z.array(PipelineStageSchema),
}).passthrough();

export type PluginPipeline = z.infer<typeof PluginPipelineSchema>;

export const PluginManifestSchema = z.object({
  $schema:     z.string().optional(),
  specVersion: OpenPixoSpecVersionSchema.optional(),
  name:        z.string().min(1).regex(/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)?$/),
  title:       z.string().optional(),
  title_i18n:  LocalizedTextSchema.optional(),
  version:     z.string().min(1),
  description: z.string().optional(),
  description_i18n: LocalizedTextSchema.optional(),
  examples: z.array(PluginExampleSchema).optional(),
  author:   z.object({
    name: z.string().optional(),
    url:  z.string().optional(),
  }).passthrough().optional(),
  license:  z.string().optional(),
  homepage: z.string().optional(),
  // ISO 8601 timestamp of when the plugin was first published to its
  // catalog. Shipped metadata — unlike the installed-record timestamps it
  // does not depend on when a particular machine seeded its database, so
  // recency ordering survives fresh installs and catalog re-stamps.
  publishedAt: z.string().optional(),
  icon:     z.string().optional(),
  tags:     z.array(z.string()).optional(),
  compat: z.object({
    agentSkills:   z.array(RefPathSchema).optional(),
    claudePlugins: z.array(RefPathSchema).optional(),
  }).passthrough().optional(),
  pixo: z.object({
    kind:     z.enum(['skill', 'scenario', 'atom', 'bundle', 'recipe', 'style']).optional(),
    recipe: RecipeSchema.optional(),
    style: ArtStyleSchema.optional(),
    taskKind: z.enum(['new-generation', 'code-migration', 'figma-migration', 'tune-collab']).optional(),
    mode:     z.string().optional(),
    platform: z.string().optional(),
    scenario: z.string().optional(),
    engineRequirements: z.object({
      pixo: z.string().optional(),
    }).passthrough().optional(),
    preview: z.object({
      type:   z.string().optional(),
      entry:  z.string().optional(),
      poster: z.string().optional(),
      video:  z.string().optional(),
      gif:    z.string().optional(),
      // How the gallery bakes this HTML preview's hover clip: 'scroll' (vertical
      // pan), 'deck' (walk a horizontal slideshow), 'static' (hold a single
      // screen). Omit to auto-detect from the page's scroll height.
      motion: z.enum(['scroll', 'deck', 'static']).optional(),
    }).passthrough().optional(),
    useCase: z.object({
      query: z.union([z.string(), LocalizedTextSchema]).optional(),
      exampleOutputs: z.array(z.object({
        path:  z.string(),
        title: z.string().optional(),
      }).passthrough()).optional(),
    }).passthrough().optional(),
    context: z.object({
      skills:        z.array(ReferenceSchema).optional(),
      designSystem:  z.union([
        ReferenceSchema,
        z.object({ ref: z.string().optional(), primary: z.boolean().optional() }).passthrough(),
      ]).optional(),
      assets:        z.array(z.string()).optional(),
      claudePlugins: z.array(ReferenceSchema).optional(),
      mcp:           z.array(McpServerSpecSchema).optional(),
      atoms:         z.array(z.string()).optional(),
    }).passthrough().optional(),
    pipeline: PluginPipelineSchema.optional(),
    inputs: z.array(InputFieldSchema).optional(),
    capabilities: z.array(z.string()).optional(),
  }).passthrough().superRefine((pixo, ctx) => {
    if (pixo.kind === 'style' && !pixo.style) ctx.addIssue({ code: 'custom', message: 'Style plugins require pixo.style' });
    if (pixo.kind !== 'recipe') return;
    if (!pixo.recipe) { ctx.addIssue({ code: 'custom', message: 'Recipe plugins require pixo.recipe' }); return; }
    if (pixo.recipe.surface === 'code' && !pixo.useCase?.query) ctx.addIssue({ code: 'custom', message: 'Code recipes require pixo.useCase.query' });
    if (pixo.recipe.surface === 'code') validateRecipeTemplateVariables(pixo.useCase?.query, pixo.recipe, message => ctx.addIssue({ code: 'custom', message }));
  }).optional(),
}).passthrough();

export type PluginManifest = z.infer<typeof PluginManifestSchema>;
