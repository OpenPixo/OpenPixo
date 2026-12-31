import { readdir } from 'node:fs/promises';
import path from 'node:path';
import {
  GAME_ENGINE_NAMES,
  GAME_PLAN_PROJECT_KINDS,
  GAME_PLAN_RECORD_MAX_CHARS,
  type ArtStyle,
  type GameEngineId,
  type GameEngineOption,
  type GamePlanArtStyle,
  type GamePlanPromptInput,
  type GamePlanState,
  type GameProjectSetup,
  type GameTemplateSummary,
  type ProjectMetadata,
  writtenLanguage,
} from '@openpixo/contracts';
import { isPlanFilePath } from '../projects/plan-file-names.js';

export function newGamePlan(now: number): GamePlanState {
  return { status: 'planning', startedAt: now };
}

/**
 * The plan as every build turn reads it: the agent's last message before the user
 * approved, without question forms or host markers. Recorded at approval because the
 * transcript a new session is seeded with can leave it out (another agent's turns cut
 * it, a long message is truncated). Undefined when nothing is left to record.
 */
export function approvedPlanText(content: string | null | undefined): string | undefined {
  if (typeof content !== 'string') return undefined;
  const text = content
    .replace(/<question-form\b[\s\S]*?<\/question-form>/giu, '')
    .replace(/<pixo-title>[\s\S]*?<\/pixo-title>/giu, '')
    .replace(/<pixo-[a-z-]+\b[^>]*\/>/giu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
  if (!text) return undefined;
  return text.length > GAME_PLAN_RECORD_MAX_CHARS ? `${text.slice(0, GAME_PLAN_RECORD_MAX_CHARS).trimEnd()}\n[…]` : text;
}

/**
 * The language the suggestions under a reply are written in. One click sends such a line in the user's name, so once
 * there is a plan it is the plan's language, as for the rest of the build, and the window's only until then.
 */
export function suggestionLocale(metadata: Pick<ProjectMetadata, 'gamePlan'> | null | undefined, locale: unknown): string | undefined {
  return writtenLanguage(metadata?.gamePlan?.approvedPlan) ?? (typeof locale === 'string' ? locale : undefined);
}

/** Whether a project of this kind can be a game at all. */
export function gamePlanAppliesToKind(kind: unknown): boolean {
  return (GAME_PLAN_PROJECT_KINDS as readonly unknown[]).includes(kind);
}

// A folder with only these is still a new game: version control, editor state,
// the host's staged skills, Studio character/source records, and notes people write before they start.
const NOT_WORK = /^(\.git|\.gitignore|\.gitattributes|\.openpixo|\.pixo-skills|\.claude|\.codex|\.vscode|\.idea|\.DS_Store|Thumbs\.db|desktop\.ini|README(\..*)?|LICENSE(\..*)?)$/i;

// Art and sound alone are not a game yet: concept samples from planning, or the
// references someone gathered before starting, must not block a starter.
const MEDIA_FILE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|wav|mp3|ogg|m4a|flac|mp4|webm|mov)$/i;
// A design handed over as a document is not a game either. A page is a design under `references/`,
// where the new-game window puts them, or in the project's root, and there never as `index.html`,
// which a web game opens with.
const DOCUMENT_FILE = /\.(md|markdown|txt|pdf|docx?|odt|rtf|xlsx?|csv)$/iu;
const DESIGN_PAGE = /^(?:references\/.+|(?!index\.)[^/]+)\.html?$/iu;
const MAX_ENTRIES_CHECKED = 5000;

// What installing, running or building a starter leaves beside it.
const GENERATED = /^(node_modules|dist|logs|\.godot|\.pnpm-store|\.file-versions|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;

/**
 * True when the folder holds anything beyond what a new game folder may
 * contain: any file other than notes, tool state, Workshop packs and media, at
 * any depth. A folder too large to walk cheaply is not a new one.
 * A plan file counts: someone planned a game there. `ownPlan` leaves it out, for a project whose
 * own plan it is. `texts` leaves out documents: the agent's notes, and a design the user gave.
 * `starter`: files of a starter nobody has changed, by project path. They and what comes from running it are left out,
 * such as the import settings Godot puts beside a picture or a sound.
 */
export async function folderHoldsExistingWork(
  dir: string, { ownPlan = false, texts = false, starter }: { ownPlan?: boolean; texts?: boolean; starter?: ReadonlySet<string> } = {},
): Promise<boolean> {
  const root = path.resolve(dir);
  const pending = [root];
  let checked = 0;
  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await readdir(current, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (NOT_WORK.test(entry.name) || (ownPlan && current === root && isPlanFilePath(entry.name))) continue;
      if (starter?.size && GENERATED.test(entry.name)) continue;
      if ((checked += 1) > MAX_ENTRIES_CHECKED) return true;
      const next = path.join(current, entry.name);
      const inProject = path.relative(root, next).replaceAll('\\', '/');
      if (entry.isDirectory()) {
        if (inProject.toLowerCase() === 'assets/packs') continue;
        pending.push(next);
      } else if (!starter?.has(inProject) && !MEDIA_FILE.test(entry.name) && !(texts && (DOCUMENT_FILE.test(entry.name) || DESIGN_PAGE.test(inProject)))) {
        const imported = starter?.size && entry.isFile() ? /^(.+)\.import$/u.exec(entry.name)?.[1] : undefined;
        if (!imported || !MEDIA_FILE.test(imported) || !entries.some(item => item.name === imported && item.isFile())) return true;
      }
    }
  }
  return false;
}

/** Tools a starter engine needs, by logical id. A web engine needs one package manager. */
const STARTER_ENGINE_TOOLS: Partial<Record<GameEngineId, { anyOf: string[]; report: string }>> = {
  phaser: { anyOf: ['npm', 'pnpm'], report: 'npm' },
  threejs: { anyOf: ['npm', 'pnpm'], report: 'npm' },
  godot: { anyOf: ['godot'], report: 'godot' },
};

/** Engines OpenPixo can verify without shipping a starter; offered only when already installed. */
const INSTALLED_ONLY_ENGINES: ReadonlyArray<{ engine: GameEngineId; tool: string }> = [
  { engine: 'unity', tool: 'unity' },
  { engine: 'cocos-creator', tool: 'cocosCreator' },
  { engine: 'bevy', tool: 'cargo' },
];

/**
 * What the agent may honestly offer: every engine with a starter, marked by
 * whether this machine can run it, plus engines the host can verify when the
 * user already has them. The sample is a finished game, not a starting point.
 */
export function gameEngineOptions(
  templates: readonly GameTemplateSummary[],
  resolveTool: (id: string) => string | null,
): GameEngineOption[] {
  // Starters share tools. Probe each once per listing, including missing tools.
  const availability = new Map<string, boolean>();
  function hasTool(id: string): boolean {
    if (!availability.has(id)) availability.set(id, Boolean(resolveTool(id)));
    return availability.get(id) === true;
  }
  const options = new Map<GameEngineId, GameEngineOption>();
  for (const template of templates) {
    if (template.id === 'phaser3-sample-platformer') continue;
    const needs = STARTER_ENGINE_TOOLS[template.engine];
    const available = !needs || needs.anyOf.some(hasTool);
    const option = options.get(template.engine) ?? {
      engine: template.engine,
      name: GAME_ENGINE_NAMES[template.engine] ?? template.engine,
      templates: [],
      available,
      missingTools: available || !needs ? [] : [needs.report],
    };
    option.templates.push({
      id: template.id, name: template.name,
      ...(template.genres && { genres: template.genres }),
      ...(template.perspectives && { perspectives: template.perspectives }),
      ...(template.architecture && { architecture: template.architecture }),
    });
    options.set(template.engine, option);
  }
  for (const { engine, tool } of INSTALLED_ONLY_ENGINES) {
    if (!options.has(engine) && hasTool(tool)) {
      options.set(engine, { engine, name: GAME_ENGINE_NAMES[engine] ?? engine, templates: [], available: true, missingTools: [] });
    }
  }
  return [...options.values()];
}

/** Every installed look by name; the ones the user picked to compare also carry the notes their samples need. */
export function planArtStyles(styles: readonly ArtStyle[], setup: GameProjectSetup | null | undefined): GamePlanArtStyle[] {
  const compared = setup?.art?.styleOptions ?? [];
  return styles.map(({ id, title, prompt, negativePrompt }) => ({ id, title, ...(compared.includes(id) ? { prompt, negativePrompt } : {}) }));
}

/** The plan facts one run's prompt needs; null when the project has no plan state. */
export async function gamePlanPromptInput(
  metadata: Pick<ProjectMetadata, 'gamePlan' | 'templateId'> | null | undefined,
  deps: {
    engineOptions: () => Promise<GameEngineOption[]>;
    artStyles: () => ReadonlyArray<GamePlanArtStyle>;
  },
): Promise<GamePlanPromptInput | null> {
  const plan = metadata?.gamePlan;
  if (!plan) return null;
  // Also for a project that has an engine: planning may find another starter fits better, and the first build then swaps it.
  const engineOptions = await deps.engineOptions().catch(() => []);
  const starter = plan.starters?.at(-1);
  return {
    status: plan.status,
    ...(engineOptions.length ? { engineOptions } : {}),
    ...(plan.status === 'planning' ? { artStyles: deps.artStyles() } : {}),
    ...(plan.status === 'approved' && plan.approvedPlan ? { approvedPlan: plan.approvedPlan } : {}),
    ...(starter?.planned !== undefined && starter.templateId === metadata.templateId ? { settledEngine: starter.planned } : {}),
  };
}
