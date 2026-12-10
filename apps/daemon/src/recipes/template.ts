import { createHash } from 'node:crypto';
import type { CharacterCard, EngineProfile, Recipe } from '@openpixo/contracts';
import { isRecipeRelativePath } from '@openpixo/contracts';

export function validateRecipeInputs(recipe: Recipe, supplied: Record<string, unknown>): Record<string, unknown> {
  const inputs: Record<string, unknown> = {};
  for (const name of Object.keys(supplied)) if (!recipe.inputs.some(field => field.name === name)) throw new Error(`Unknown input: ${name}`);
  for (const field of recipe.inputs) {
    let value = supplied[field.name] ?? field.default;
    if (value === undefined || value === '') { if (field.required) throw new Error(`Missing input: ${field.name}`); if (value === undefined) continue; }
    const type = field.type ?? 'string';
    if (type === 'number' || type === 'count') {
      if (typeof value === 'string' && value.trim()) value = Number(value);
      if (typeof value !== 'number' || !Number.isFinite(value) || (type === 'count' && (!Number.isInteger(value) || value < 1 || value > 32))) throw new Error(`Invalid numeric input: ${field.name}`);
    } else if (type === 'boolean') {
      if (value === 'true' || value === 'false') value = value === 'true';
      if (typeof value !== 'boolean') throw new Error(`Invalid boolean input: ${field.name}`);
    } else {
      if (typeof value !== 'string') throw new Error(`Input must be text: ${field.name}`);
      if (type === 'select' && !field.options?.includes(value)) throw new Error(`Invalid option: ${field.name}`);
      if (type === 'aspect' && !/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(value)) throw new Error(`Invalid aspect: ${field.name}`);
      if (['image-ref', 'asset-ref', 'file'].includes(type) && !isRecipeRelativePath(value)) throw new Error(`Invalid reference: ${field.name}`);
    }
    inputs[field.name] = value;
  }
  for (const group of recipe.oneOf ?? []) {
    const given = group.filter(name => inputs[name] !== undefined && inputs[name] !== '');
    if (given.length === 0) throw new Error(`Missing input: one of ${group.join(', ')}`);
    if (given.length > 1) throw new Error(`Give only one of: ${group.join(', ')}`);
  }
  return inputs;
}

/** What a recipe's `{{character.*}}` templates read. */
export type RecipeCharacterFields = Pick<CharacterCard, 'slug' | 'name' | 'description' | 'style'>;

/**
 * A picture standing in for a saved character (specs/current/tools-page.md §4): the picture is
 * the design reference, and its file name names the files. An uploaded picture is named by its
 * hash, so it gives a short `character-<hash>` name.
 */
export function pictureCharacter(picture: string): RecipeCharacterFields {
  const base = (picture.split(/[\\/]/u).at(-1) ?? '').replace(/\.[^.]*$/u, '');
  const slug = /^[a-f0-9]{64}$/u.test(base) ? `character-${base.slice(0, 8)}` : pictureSlug(base);
  return { slug, name: 'the character shown in the reference image', description: 'drawn exactly as the reference image shows it, same design, colours and proportions', style: '' };
}

/**
 * A folder name every engine takes (lowercase ASCII letters, digits, hyphens), read from a
 * picture's own name. Characters with no ASCII form (`勇者`, `法师`) are not dropped silently:
 * the slug then ends in a short hash of the whole name, so two such pictures never share a folder
 * and the same picture always gets the same one.
 */
function pictureSlug(base: string): string {
  const folded = base.normalize('NFKD').replace(/\p{M}/gu, '');
  const ascii = (max: number) => folded.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, max).replace(/-+$/u, '');
  if (!/[^\x00-\x7f]/u.test(folded) && ascii(60)) return ascii(60);
  const hash = createHash('sha256').update(base.normalize('NFC')).digest('hex').slice(0, 8);
  return `${ascii(50) || 'character'}-${hash}`;
}

/**
 * The picture input that stands in for this recipe's character, when the user gave a picture
 * instead of a character: an image-ref in the same `oneOf` group as a character-ref.
 */
export function standInPicture(recipe: Recipe, inputs: Record<string, unknown>): string | null {
  for (const group of recipe.oneOf ?? []) {
    const fields = group.map(name => recipe.inputs.find(field => field.name === name));
    if (!fields.some(field => field?.type === 'character-ref')) continue;
    const picture = fields.find(field => field?.type === 'image-ref' && typeof inputs[field.name] === 'string' && inputs[field.name] !== '');
    if (picture) return String(inputs[picture.name]);
  }
  return null;
}

export function recipeVariables(inputs: Record<string, unknown>, engine?: EngineProfile | null, character?: RecipeCharacterFields): Record<string, unknown> {
  const root = (engine?.assetRoots[0] || 'assets').replaceAll('\\', '/').replace(/\/$/, '') || 'assets';
  return { ...inputs, 'engine.id': engine?.engine ?? 'unknown', 'engine.assetRoot': root,
    ...Object.fromEntries(Object.entries({ sprite: 'sprites', texture: 'textures', ui: 'ui', audio: 'audio', model: 'models' })
      .map(([key, dir]) => [`engine.${key}Root`, `${root}/${dir}`])),
    ...(character ? Object.fromEntries(['slug', 'name', 'description', 'style'].map(key => [`character.${key}`, character[key as keyof RecipeCharacterFields]])) : {}),
  };
}
export function renderRecipeTemplate(template: string, variables: Record<string, unknown>): string {
  return template.replace(/\{\{([^{}]*)\}\}/g, (_match, name: string) => {
    const value = Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : undefined;
    if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`Missing template variable: ${name}`);
    return String(value);
  });
}
export function renderRecipeParams(value: Record<string, unknown> | undefined, variables: Record<string, unknown>): Record<string, unknown> {
  function render(item: unknown): unknown {
    if (typeof item === 'string') {
      const rendered = renderRecipeTemplate(item, variables);
      // Select inputs carry strings; a whole numeric slot must reach the typed asset op as a number.
      return /^\{\{[^{}]+\}\}$/.test(item) && /^-?\d+(?:\.\d+)?$/.test(rendered) ? Number(rendered) : rendered;
    }
    if (Array.isArray(item)) return item.map(render);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, val]) => [key, render(val)]));
    return item;
  }
  return render(value ?? {}) as Record<string, unknown>;
}
