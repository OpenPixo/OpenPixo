import { usesBundledOpenCode } from './byok-opencode.js';

/**
 * How each runtime waits for a slow command, and how it starts a worker. Checked offline with
 * scripted model servers on 2026-12-27 and 28 against Codex 0.177.4, Claude Code 2.1.312,
 * agy 1.6.4 and the bundled OpenCode (docs/agent-adapters.md, "Waiting and workers").
 */
interface RuntimeWork { wait: string; worker: string }

const SLOW_COMMANDS = 'picture waits, `game verify`, `game playtest`, builds and installs';

const CODEX: RuntimeWork = {
  // `exec_command` hands back after about 30 seconds whatever it is asked for; `write_stdin` does not.
  wait: `Your shell hands a slow command back while it still runs, and each time you ask again your whole conversation is read again. Let one \`exec\` script wait to the end of ${SLOW_COMMANDS}:

\`\`\`js
// @exec: {"yield_time_ms": 120000}
let r = await tools.exec_command({ cmd: "<command>", yield_time_ms: 30000 }), out = r.output;
while (r.session_id != null) { r = await tools.write_stdin({ session_id: r.session_id, chars: "", yield_time_ms: 110000 }); out += r.output; }
text(out);
\`\`\`

If the script itself is handed back, call \`wait\` with \`yield_time_ms: 120000\`. Without an \`exec\` tool, call \`write_stdin\` with empty \`chars\` and \`yield_time_ms: 110000\`. Use this only for commands that end by themselves, never for a server.`,
  // Codex refuses a name it has used before in the conversation, also when that worker is long gone.
  worker: 'Start a worker with `spawn_agent`: `task_name` `art` or `checker` (the next one in this conversation `art_2` or `checker_2`, and so on), `fork_turns: "none"`, and the brief as `message`. Leave `model` and `reasoning_effort` out. When you have nothing left to do without its report, call `wait_agent` once with `timeout_ms: 1800000`: it returns as soon as the worker is done. A worker still running when your turn ends is stopped and its work lost.',
};

const CLAUDE: RuntimeWork = {
  wait: `Give Bash \`timeout: 300000\` for ${SLOW_COMMANDS}. When you have other work to do meanwhile, start the command with \`run_in_background: true\`: you are told when it ends. Never check on it with \`sleep\`, a loop or by reading its output again and again.`,
  worker: 'Start a worker with the `Agent` tool: `subagent_type: "general-purpose"`, `run_in_background: true`, and the brief as `prompt`. Leave `model` out. You are told when it is done, so never check on it. When you have nothing left to do without its report, say in one line what you are waiting for and stop: its report wakes you, and you finish the stage then.',
};

const OPENCODE: RuntimeWork = {
  wait: `Your shell stops a command after 2 minutes unless you allow more: set \`timeout: 300000\` for ${SLOW_COMMANDS}. Tool calls in one reply run at the same time, so put a wait and the edits that do not depend on it into the same reply.`,
  worker: 'Start a worker with the `task` tool: `subagent_type: "general"` and the brief as `prompt`. The call lasts until the worker is done, and calls in one reply run at the same time. So send it in one reply together with the edits you can already make, and with the other worker when both are due.',
};

const ANTIGRAVITY: RuntimeWork = {
  wait: `\`run_command\` hands a slow command back after \`WaitMsBeforeAsync\` (at most 10000) and you are told when it ends. Do other work meanwhile. With none left, stop calling tools: the end of ${SLOW_COMMANDS} wakes you. Never ask for the status, list the folder or set a timer to wait.`,
  worker: 'Start a worker with `invoke_subagent`: `TypeName` `self`, `Role` `art` or `checker`, and the brief as `Prompt`. Never use the `image-generator` type: this project\'s pictures are made with OpenPixo\'s command. You are told when the worker is done. With nothing left to do without its report, stop calling tools: the report wakes you, and you finish the stage then.',
};

function runtimeWork(agentId: string | null | undefined, streamFormat: string | undefined): RuntimeWork | null {
  if (streamFormat === 'plain') return null;
  if (streamFormat === 'claude-stream-json') return CLAUDE;
  if (agentId === 'codex') return CODEX;
  if (agentId === 'antigravity') return ANTIGRAVITY;
  if (agentId === 'opencode' || usesBundledOpenCode(agentId)) return OPENCODE;
  return null;
}

export const waitNoteForRuntime = (agentId: string | null | undefined, streamFormat: string | undefined): string | null =>
  runtimeWork(agentId, streamFormat)?.wait ?? null;

export const workerNoteForRuntime = (agentId: string | null | undefined, streamFormat: string | undefined): string | null =>
  runtimeWork(agentId, streamFormat)?.worker ?? null;
