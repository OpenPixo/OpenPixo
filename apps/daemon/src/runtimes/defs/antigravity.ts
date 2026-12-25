import { agentCapabilities } from '../capabilities.js';
import { DEFAULT_MODEL_OPTION } from './shared.js';
import type { RuntimeAgentDef, RuntimeModelOption } from '../types.js';

/**
 * Google Antigravity's CLI, `agy` (measured on 1.5.20). Recordings and what
 * each one proves: `apps/daemon/tests/fixtures/antigravity-cli-recordings/`.
 *
 * - The prompt is plain text on stdin with `--output-format stream-json`; agy
 *   reads stdin to EOF and runs one turn, so it takes the daemon's file-backed
 *   stdin like OpenCode and never meets the Windows command-line limit.
 * - agy reports its own `conversation_id` on `init`; a follow-up turn passes it
 *   back with `--conversation <id>`.
 * - Headless agy cannot ask for a permission, so it refuses whatever needs one
 *   (shell commands, MCP tools). A normal turn therefore runs with
 *   `--dangerously-skip-permissions`, as every other runtime runs unattended.
 * - A long conversation is compacted to a prefix of the first message, so the
 *   daemon also hands agy a rules folder of its own (`standingRulesFolder`,
 *   runtimes/antigravity-standing-rules.ts; measured on 1.6.1).
 */

export const ANTIGRAVITY_SKIP_PERMISSIONS_FLAG = '--dangerously-skip-permissions';

/**
 * A read-only turn (Plan mode, or a new game before its plan is approved).
 * Without the skip flag agy refuses every command and MCP call on its own, and
 * this deny rule refuses every file write and edit: `write_file` is the
 * permission agy checks for `write_to_file`, `edit_file` and the other edit
 * tools. Not `--mode plan`: that runs agy's own plan document and approval
 * flow, and the plan here is written in chat.
 *
 * `mcp(*)` also outranks the user's saved allow grants for MCP tools. It stays
 * whole, so these turns get no `pixo_plan` server: agy 1.5.32 loads servers only
 * from config files and ranks Deny > Ask > Allow with no exclusion, so no rule
 * can spare one server (docs/agent-adapters.md, "No planning tool in Plan mode").
 */
export const ANTIGRAVITY_READ_ONLY_SETTINGS = JSON.stringify({
  permissions: { deny: ['write_file(*)', 'run_command(*)', 'mcp(*)'] },
});

const ANTIGRAVITY_REASONING_OPTIONS: RuntimeModelOption[] = [
  { id: 'default', label: 'Default' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'XHigh' },
  { id: 'max', label: 'Max' },
];

/** `gemini-4-neon-high` already says its effort: agy refuses a second, different one. */
const EFFORT_IN_MODEL_ID = /-(?:low|medium|high|xhigh|max)$/u;

const ANTIGRAVITY_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

/**
 * Parse `agy models`: a progress line, then one `<id>\t<label>` row per model.
 * The list depends on the signed-in account, so a failed or empty listing
 * leaves only the account's own default.
 */
export function parseAntigravityModels(stdout: string): RuntimeModelOption[] | null {
  const models: RuntimeModelOption[] = [DEFAULT_MODEL_OPTION];
  const seen = new Set<string>();
  for (const line of String(stdout || '').split(/\r?\n/u)) {
    const [rawId, ...rest] = line.split('\t');
    const id = rawId?.trim() ?? '';
    if (!ANTIGRAVITY_MODEL_ID.test(id) || rest.length === 0 || seen.has(id)) continue;
    seen.add(id);
    const label = rest.join('\t').trim();
    // An empty list, not a missing one, so the Thinking picker is hidden for this model.
    models.push({ id, label: label || id, ...(EFFORT_IN_MODEL_ID.test(id) ? { reasoningOptions: [] } : {}) });
  }
  return models.length > 1 ? models : null;
}

export const antigravityAgentDef = {
  id: 'antigravity',
  name: 'Antigravity',
  bin: 'agy',
  versionArgs: ['--version'],
  helpArgs: ['--help'],
  capabilityFlags: {
    [ANTIGRAVITY_SKIP_PERMISSIONS_FLAG]: 'skipPermissions',
    '--conversation': 'conversation',
    '--settings': 'settings',
    '--effort': 'effort',
    '--model': 'model',
    '--add-dir': 'addDir',
  },
  listModels: {
    args: ['models'],
    parse: parseAntigravityModels,
    timeoutMs: 20_000,
  },
  fallbackModels: [DEFAULT_MODEL_OPTION],
  reasoningOptions: ANTIGRAVITY_REASONING_OPTIONS,
  buildArgs: (_prompt, _imagePaths, extraAllowedDirs = [], options = {}, runtimeContext = {}) => {
    const caps = agentCapabilities.get('antigravity') || {};
    const args = ['--output-format', 'stream-json'];
    if (caps.model !== false && options.model && options.model !== DEFAULT_MODEL_OPTION.id) {
      args.push('--model', options.model);
    }
    if (caps.effort && options.reasoning && options.reasoning !== 'default' && !EFFORT_IN_MODEL_ID.test(options.model ?? '')) {
      args.push('--effort', options.reasoning);
    }
    if (!runtimeContext.readOnlyTurn && caps.addDir !== false) {
      for (const dir of extraAllowedDirs) {
        if (typeof dir === 'string' && dir.length > 0) args.push('--add-dir', dir);
      }
    }
    // OpenPixo's standing rules: agy keeps a workspace folder's rules in its
    // system instruction through a compaction. The folder is daemon data, not
    // the game, so a read-only turn gets it too; its deny rules still stop writes.
    if (runtimeContext.standingRulesDir && caps.addDir !== false) {
      args.push('--add-dir', runtimeContext.standingRulesDir);
    }
    const resumeSessionId =
      typeof runtimeContext.resumeSessionId === 'string' && runtimeContext.resumeSessionId.length > 0
        ? runtimeContext.resumeSessionId
        : null;
    if (resumeSessionId && caps.conversation !== false) {
      args.push('--conversation', resumeSessionId);
    }
    if (runtimeContext.readOnlyTurn) {
      // A build without `--settings` cannot be held read-only; refuse rather
      // than run a planning turn that could change the project.
      if (caps.settings !== true) {
        throw new Error('This Antigravity CLI cannot keep a planning turn read-only. Update it with `agy update`.');
      }
      args.push('--settings', ANTIGRAVITY_READ_ONLY_SETTINGS);
    } else if (caps.skipPermissions) {
      args.push(ANTIGRAVITY_SKIP_PERMISSIONS_FLAG);
    }
    return args;
  },
  promptViaStdin: true,
  resumesSessionViaCli: true,
  capturesSessionIdFromStream: true,
  standingRulesFolder: true,
  streamFormat: 'json-event-stream',
  eventParser: 'antigravity',
  supportsCustomModel: false,
  installUrl: 'https://antigravity.google/cli',
  docsUrl: 'https://antigravity.google/docs/cli-overview',
} satisfies RuntimeAgentDef;
