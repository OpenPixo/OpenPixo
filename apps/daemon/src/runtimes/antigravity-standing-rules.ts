import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { composeOpenPixoStandingRules, type GameProjectPromptInput } from '@openpixo/contracts';
import { gameWorkersForRun } from '../game/worker-guides.js';
import { waitNoteForRuntime } from './agent-work-note.js';

/**
 * OpenPixo's instructions where Antigravity keeps them through a compaction.
 *
 * agy sends the daemon's prompt as the first user message. When a conversation
 * grows, it replaces the history with a summary that keeps only a prefix of
 * each earlier request, about 10k characters of a 98k prompt, so the CLI form,
 * the skill index and the verify block are lost (毒茶 run, D7). agy puts the
 * rules of every workspace folder, `--add-dir` ones included, into its system
 * instruction, and a compaction leaves that unchanged (agy 1.6.1 against a
 * recorded fake model, docs/agent-adapters.md "Instructions that survive
 * compaction").
 *
 * So each Antigravity turn gets a folder in daemon data, outside the game, with
 * two files: an always-on rule holding `composeOpenPixoStandingRules`, and the
 * complete stable instructions that rule tells the agent to reread. The folder
 * is per conversation, so its path, and with it agy's system instruction, stays
 * the same from turn to turn. Both files are rewritten every turn: they follow
 * the turn's mode, and an edit by the agent does not carry over.
 */

/** agy loads `.agents/rules/*.md` with this trigger. `AGENTS.md` is left to the game's own notes. */
export const ANTIGRAVITY_STANDING_RULE_FILE = path.join('.agents', 'rules', 'openpixo.md');
/** Not a rule file name, so agy lists it only as a file the agent can read. */
export const ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE = 'openpixo-instructions.md';

const RULE_FRONTMATTER = '---\ntrigger: always_on\n---\n';
const PLAIN_ID = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/u;

export interface AntigravityStandingRulesLocation {
  /** The resolved daemon data root (`RUNTIME_DATA_DIR`). */
  dataDir: string;
  projectId: string | null | undefined;
  conversationId?: string | null | undefined;
  /** Names the folder of a run that belongs to no conversation. */
  runId?: string | null | undefined;
}

/** The run's standing rules folder, or null when an id is not a plain name. */
export function antigravityStandingRulesDir(input: AntigravityStandingRulesLocation): string | null {
  const project = input.projectId == null || input.projectId === '' ? 'no-project' : input.projectId;
  if (!PLAIN_ID.test(project)) return null;
  let leaf: string | null = null;
  if (typeof input.conversationId === 'string' && input.conversationId !== '') {
    leaf = PLAIN_ID.test(input.conversationId) ? input.conversationId : null;
  } else if (typeof input.runId === 'string' && PLAIN_ID.test(input.runId)) {
    leaf = `run-${input.runId}`;
  }
  if (!leaf) return null;
  return path.join(input.dataDir, 'agent-runtime', 'antigravity', 'standing-rules', project, leaf);
}

export interface StageAntigravityStandingRulesInput extends AntigravityStandingRulesLocation {
  /** The same input this turn's game prompt was composed from. */
  promptInput: GameProjectPromptInput;
  /** The `## Project skills` index this turn's prompt carries; empty when none. */
  skillIndex: string;
  /** The turn's complete stable instructions, as the first message carries them. */
  instructions: string;
}

/**
 * Write this turn's standing rules and complete instructions, and return the
 * folder to pass to agy with `--add-dir`. Null when there is nothing to keep
 * (a text-only run) or the ids cannot name a folder. A write failure throws.
 */
export async function stageAntigravityStandingRules(input: StageAntigravityStandingRulesInput): Promise<string | null> {
  const dir = antigravityStandingRulesDir(input);
  if (!dir) return null;
  const instructionsPath = path.join(dir, ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE);
  const rules = composeOpenPixoStandingRules({
    ...input.promptInput,
    waitNote: waitNoteForRuntime('antigravity', input.promptInput.streamFormat),
    workers: gameWorkersForRun({ ...input.promptInput, agentId: 'antigravity' }),
    instructionsPath,
    skillIndex: input.skillIndex,
  });
  if (!rules) return null;
  await writeAtomically(instructionsPath, input.instructions);
  await writeAtomically(path.join(dir, ANTIGRAVITY_STANDING_RULE_FILE), `${RULE_FRONTMATTER}${rules}\n`);
  return dir;
}

/** Another run of the conversation, or agy itself, may be reading the file. */
async function writeAtomically(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}
