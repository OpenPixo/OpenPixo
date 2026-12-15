import { z } from 'zod';
import { isRecipeRelativePath, type PluginManifest, type Recipe, type RecipeDimension, type RecipeSurface } from '../plugins/manifest.js';

export interface RecipeSummary {
  id: string;
  title: string;
  title_i18n?: PluginManifest['title_i18n'];
  description: string;
  description_i18n?: PluginManifest['description_i18n'];
  version: string;
  surface: RecipeSurface;
  category: string;
  engines: string[];
  requires: string[];
  /** A current evaluation passed (local execution for tools, real generation for model recipes). */
  verified?: boolean;
  preview?: string;
  examples?: PluginManifest['examples'];
  whenToUse?: string;
  dimension?: RecipeDimension[];
  acts?: Recipe['acts'];
  /** It needs a character card, which only a game has: 生成 offers it only with a game picked. */
  needsGame?: boolean;
  /** A local tool (`isLocalRecipe`): free, made on this computer, offered on a result with one picture. */
  local?: boolean;
  /** A local tool's one choice, offered as buttons on the result (`colors`: 8 · 16 · 32). */
  choice?: RecipeToolChoice;
  /**
   * A tool on the Tools page (工具): its section, and its later steps in order, the action
   * recipes whose `acts.recipes` names it (a walk sheet's step animates it).
   */
  tool?: NonNullable<Recipe['tool']> & { steps: string[] };
}
/** The one select input of a local tool, as the result's tool buttons offer it. */
export interface RecipeToolChoice {
  name: string;
  options: string[];
  default?: string;
  optionLabels_i18n?: Record<string, Record<string, string>>;
}
export interface RecipeDetail extends RecipeSummary { manifest: PluginManifest }
export interface RecipeQuote { credits: number }
export interface RecipeCandidate {
  id: string;
  index: number;
  stagedFiles: Array<{ role: 'primary' | 'derived'; ref: string; mime: string }>;
  checks: Array<{
    check: string;
    ok: boolean;
    detail?: string;
    /** Icon sheets use one-based cells in reading order, including missing requested items. */
    cell?: number;
    item?: string;
    /** Empty icons are omitted from the saved slices. Edge contact is advisory. */
    issue?: 'empty' | 'edge';
  }>;
  adoptedPaths?: string[];
  /** The game `adoptedPaths` are in, for a run made with no game; a game's run is saved only into its own. */
  adoptedProjectId?: string;
  mediaTaskId?: string;
  error?: string;
  errorCode?: string;
  errorReason?: string;
}
/** Who started a run, decided by the daemon from the request's tool token, never from its body. */
export type RecipeRunOrigin = 'user' | 'agent';
export interface RecipeRun {
  id: string;
  /**
   * The game the run was made for, or null for one the user made on the 生成 page with
   * no game selected. A run with no game is saved into a game the user picks on adopt.
   */
  projectId: string | null;
  recipeId: string;
  recipeVersion: string;
  /** Absent on runs recorded before the generator history existed. */
  surface?: Exclude<RecipeSurface, 'code'>;
  /** Absent on runs recorded before the generator history existed. */
  origin?: RecipeRunOrigin;
  styleId?: string | null;
  /** Project-relative style image actually included in this run, independent of its subject inputs. */
  styleReference?: string;
  inputs: Record<string, unknown>;
  model: { provider: string; id: string };
  status: 'queued' | 'generating' | 'postprocessing' | 'ready' | 'failed' | 'cancelled';
  candidates: RecipeCandidate[];
  quote?: RecipeQuote;
  error?: string;
  errorCode?: string;
  errorReason?: string;
  createdAt: number;
  updatedAt: number;
}
export const RecipeRunRequestSchema = z.object({
  recipeId: z.string().min(1),
  inputs: z.record(z.unknown()).default({}),
  model: z.string().min(1).optional(),
  styleId: z.string().min(1).nullable().optional(),
  /** Skip the game's automatic style image for this run. Explicit image inputs are preserved. */
  noReference: z.boolean().optional(),
  count: z.number().int().min(1).max(32).optional(),
  prompt: z.string().min(1).optional(),
  conversationId: z.string().optional(),
  agentId: z.string().optional(),
  /** A price the user confirmed (`POST …/recipe-runs/quote`); the run must ask for exactly what was priced. */
  quoteId: z.string().uuid().optional(),
  /** Model and inputs reviewed for an own-tool run. */
  selectionId: z.string().uuid().optional(),
  /**
   * For an action recipe: the staged result it acts on, by run and candidate, instead of a file
   * already in the game. The daemon fills the recipe's `source` input with that result's picture,
   * so the action can run before the result is saved.
   */
  sourceCandidate: z.object({ runId: z.string().uuid(), candidateId: z.string().min(1) }).strict().optional(),
}).strict();
export type RecipeRunRequest = z.infer<typeof RecipeRunRequestSchema>;

/** What `POST /api/projects/:id/recipe-runs/quote` prices: a run request, without a quote or a chat. */
export const RecipeQuoteRequestSchema = RecipeRunRequestSchema.omit({ quoteId: true, selectionId: true, conversationId: true, agentId: true });
export type RecipeQuoteRequest = z.infer<typeof RecipeQuoteRequestSchema>;

/**
 * The answer to a quote request. `paid: false` means a tool of the user's own makes
 * it without OpenPixo credits. The provider may charge separately. Include a returned
 * `selectionId` when starting to preserve the selection. `paid: true` is a price for every
 * candidate, held by the daemon until it expires; passing `quoteId` with the same
 * request spends exactly that, once.
 */
export type RecipeRunQuote =
  | { paid: false; selectionId?: string; model: { provider: string; id: string }; count: number; styleReference?: string }
  | { paid: true; quoteId: string; model: { provider: string; id: string }; count: number; styleReference?: string;
      /** Total of `candidates`. */
      credits: number;
      /** Credits the account had free when this was priced. */
      available: number;
      candidates: Array<{ credits: number }>;
      expiresAt: string;
      warnings: string[] };

/** `GET /api/projects/:id/recipe-runs`, newest first. */
export interface RecipeRunListResponse { runs: RecipeRun[] }
export const RecipeAdoptRequestSchema = z.object({ candidateIds: z.array(z.string().min(1)).min(1).max(32) }).strict();
export type RecipeAdoptRequest = z.infer<typeof RecipeAdoptRequestSchema>;

/**
 * The 生成 page's own surface, `/api/generate/*`: the same runs, quotes and adoption as
 * `/api/projects/:id/recipe-runs`, with the game in the body. `projectId` null or absent
 * makes a run with no game; its references are uploaded files (`POST /api/generate/references`).
 */
export const GenerateRunRequestSchema = RecipeRunRequestSchema.extend({ projectId: z.string().min(1).nullable().optional() }).strict();
export type GenerateRunRequest = z.infer<typeof GenerateRunRequestSchema>;
export const GenerateQuoteRequestSchema = RecipeQuoteRequestSchema.extend({ projectId: z.string().min(1).nullable().optional() }).strict();
export type GenerateQuoteRequest = z.infer<typeof GenerateQuoteRequestSchema>;
/** Saves candidates into a game: the run's own, or any game for a run made with no game. */
export const GenerateAdoptRequestSchema = RecipeAdoptRequestSchema.extend({ projectId: z.string().min(1) }).strict();
export type GenerateAdoptRequest = z.infer<typeof GenerateAdoptRequestSchema>;
/** `POST /api/generate/references`: one uploaded picture, as a reference a no-game run can name. */
export interface GenerateReferenceResponse { ref: string; mime: string; size: number }
/** Folder under the daemon's generate area that uploaded references live in; refs start with it. */
export const GENERATE_REFERENCE_DIR = 'references';
export interface RecipeCodeRunResponse { query: string; missingSkills: string[]; runId?: string; status: 'missing-skills' | 'started' }
export type RecipeRunResponse = RecipeRun | RecipeCodeRunResponse;
export type RecipeListResponse = RecipeSummary[];
export type RecipeAdoptResponse = RecipeRun;
export type RecipeCancelResponse = RecipeRun;

export const CharacterCardSchema = z.object({
  slug: z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().min(1).max(200),
  description: z.string().min(1).max(20_000),
  references: z.array(z.string().refine(isRecipeRelativePath, 'Reference must be project-relative with no ..')).max(5).default([]),
  style: z.string().max(2000).default(''),
  notes: z.string().max(20_000).default(''),
}).strict();
export type CharacterCard = z.infer<typeof CharacterCardSchema>;
export type CharacterListResponse = CharacterCard[];
export type CharacterCreateRequest = CharacterCard;
export type CharacterUpdateRequest = Partial<Omit<CharacterCard, 'slug'>>;
export interface CharacterDeleteResponse { deleted: true }
