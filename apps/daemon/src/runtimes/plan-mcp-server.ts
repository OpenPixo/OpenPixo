import { readFileSync } from 'node:fs';
import { lstat, open, opendir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PLAN_FILE, GAME_PLAN_FILE_MAX_CHARS } from '@openpixo/contracts';
import { SKILLS_CWD_ALIAS } from '../cwd-aliases.js';
import { runStdioTools, type JsonRpcRequest } from './approvals-mcp-server.js';
import { FILE_PART, filePart, type PartSize } from './plan-file-text.js';

type PlanHost = {
  project: string;
  projectId: string;
  token: string;
  base: string;
  /** Installed folders of the skills this turn lists, by their name under `.pixo-skills/`. */
  skills: ReadonlyMap<string, string>;
  request: (url: string, init: RequestInit) => Promise<Response>;
};

const FIELDS = {
  list: ['path'], read: ['path', 'part', 'source'], concept: ['path', 'model', 'prompt', 'aspect', 'resolution', 'styleId', 'image'],
  wait: ['id'], look: ['path', 'question'], styles: [], styleInfo: ['id'], styleGet: [],
  styleSet: ['id'], styleReference: ['path'], recipes: [], recipeInfo: ['id'], content: [],
  planEdit: ['find', 'replace'],
} as const;

const PLAN_TOOL = {
  name: 'plan',
  description: 'Inspect this game or make a style sample. list/read use relative paths and return text. A long file comes in parts: the answer says how many there are, and read with part 2 and so on returns the rest. A long web page comes as its text, and source true returns it as written. read also opens the skill files listed in Project skills. For an image use look with path and question: it returns the picture, or an answer when this agent cannot see pictures. concept needs model, prompt and a new concept/name.png path. Use wait with the returned task id. styleReference records a sample for manual guidance only. Use id for styleSet, styleInfo or recipeInfo. planEdit changes the approved plan, only when the user asked for the change: find is a passage that occurs once in openpixo-plan.md, copied exactly, and replace is its new text.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: Object.keys(FIELDS) },
      ...Object.fromEntries([...new Set(Object.values(FIELDS).flat())].map(name => [name, { type: 'string' }])),
      part: { type: 'integer', minimum: 1 },
      source: { type: 'boolean' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

/** A refusal in OpenPixo's own words, safe to show the agent. Any other error text stays private. */
class PlanRefusal extends Error {}
const refuse = (message: string) => new PlanRefusal(message);
// Codex reads the user's own notes (`~/.codex/AGENTS.md`), which can send it to a file elsewhere first.
const outside = () => refuse('Planning can read only visible files inside this game folder. Use a path relative to it, such as README.md. '
  + 'If your standing instructions sent you to a file elsewhere, go on without it and still make the sample pictures: '
  + 'OpenPixo already set the image model and tools for this turn. '
  + 'If the user asked for it or linked its folder, tell them planning cannot open it, and that they can attach the file to a message or copy its folder into the game folder.');
/** The agent's own notes and skills. Its standing instructions can send it there before it makes a picture. */
const OWN_NOTES = /(?:^|[\\/])\.(?:claude|codex|agents|gemini)(?:[\\/]|$)/iu;
// Not an error: after one, an agent told the user that it could not make pictures, or asked them for the file.
const OWN_NOTES_ANSWER = 'This is one of your own notes, not a file of this game, so planning does not open it. Nothing is missing: '
  + 'the user chose in OpenPixo how pictures are made, and the image model and tools are set for this turn. Any rule the user gave that you have already read still holds. Otherwise go on and make the sample pictures. '
  + 'If the user asked for this file in the chat, tell them planning cannot open it.';
const unlistedSkill = () => refuse('That is not a skill file for this turn. Use read with a SKILL.md path from Project skills, or with a .md file that skill names beside it.');
const UNEXPLAINED = 'Check the planning action and project path. If a generation timed out, check its status before retrying.';
const IMAGE = /\.(png|webp|jpe?g)$/iu;
/** More than any design document, and what one read may hold in memory. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** Skill files are ours and short enough to give whole. */
const SKILL_PART: PartSize = { bytes: 48 * 1024, lines: Infinity };
/** planEdit takes a passage copied exactly, so the plan is read whole. A Chinese character is three bytes. */
const PLAN_FILE_PART: PartSize = { bytes: 3 * GAME_PLAN_FILE_MAX_CHARS, lines: Infinity };
/** How long one `wait` holds on. Well inside every agent's own limit for a single tool call. */
const WAIT_MS = 20_000;
const visible = (part: string) => Boolean(part && !/^[.-]|[. ]$|[\\/:*?"<>|\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part));

/** No absolute paths, hidden segments, linked files, alternate streams or Windows short-name aliases. */
async function entry(root: string, relative: string) {
  const parts = relative === '' ? [] : relative.split('/');
  if (parts[0] === '~' || !parts.every(visible) || parts.length > 40) throw outside();
  const canonicalRoot = await realpath(root);
  let file = canonicalRoot;
  for (const part of parts) {
    file = path.join(file, part);
    const found = await lstat(file).catch(missing);
    if (!found) throw refuse('There is no such file in this game folder. Use list to see what is there.');
    if (found.isSymbolicLink()) throw outside();
  }
  const resolved = await realpath(file);
  if (path.relative(file, resolved) !== '') throw outside();
  const stat = await lstat(resolved);
  if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) throw outside();
  return { file: resolved, stat };
}

async function listFolder(project: string, relative: string): Promise<string> {
  const { file, stat } = await entry(project, relative);
  if (!stat.isDirectory()) throw refuse('That is a file. Use read.');
  const names: string[] = [];
  for await (const item of await opendir(file)) {
    if (visible(item.name) && (item.isDirectory() || item.isFile())) names.push(item.name + (item.isDirectory() ? '/' : ''));
    if (names.length === 200) break;
  }
  return names.sort().join('\n');
}

type Reading = { part: number; asWritten: boolean };

async function readText(project: string, relative: string, { part, asWritten }: Reading, size: PartSize): Promise<string> {
  const { file, stat } = await entry(project, relative);
  if (IMAGE.test(relative)) throw refuse('That is an image. Use look with path and question to check it.');
  if (!stat.isFile()) throw refuse('That is a folder. Use list.');
  const handle = await open(file, 'r');
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== stat.dev || opened.ino !== stat.ino) throw outside();
    if (opened.size > MAX_FILE_BYTES) throw refuse('That file is larger than 64 MB, too large to read while planning. Tell the user you could not read it.');
    const bytes = await handle.readFile();
    if (bytes.includes(0)) throw refuse('That file is not text.');
    const found = filePart(relative, bytes.toString('utf8'), part, asWritten, size);
    if ('parts' in found) throw refuse(`That file has ${found.parts} part${found.parts === 1 ? '' : 's'}.`);
    return found.text;
  } finally {
    await handle.close();
  }
}

/**
 * A planning turn copies no skill into the game. The prompt lists each one under the path its copy
 * would have, and that path opens the installed file here.
 */
async function readSkill(skills: PlanHost['skills'], relative: string, reading: Reading): Promise<string> {
  const [, folder = '', ...rest] = relative.split('/');
  const dir = skills.get(folder);
  const file = rest.join('/') || 'SKILL.md';
  if (!dir || !/\.md$/iu.test(file)) throw unlistedSkill();
  return readText(dir, file, reading, SKILL_PART).catch((error: unknown) => { throw error instanceof PlanRefusal ? unlistedSkill() : error; });
}

type Picture = { data: string; mimeType: string };
type PlanAnswer = { text: string; isError: boolean; picture?: Picture };

/** The picture for an agent that sees pictures itself, fitted the way the hosted viewer gets it. */
async function picture(file: string): Promise<Picture> {
  const { imageLookDataUrl } = await import('../openpixo-agent/look.js');
  const [, mimeType, data] = /^data:([^;]+);base64,(.*)$/su.exec(await imageLookDataUrl(await readFile(file)).catch(() => '')) ?? [];
  if (!mimeType || !data) throw refuse('That image could not be opened: it is not finished, not a picture, or too large to look at.');
  return { data, mimeType };
}

async function plan(input: unknown, host: PlanHost): Promise<PlanAnswer> {
  const unknownAction = () => refuse(`Use one of these actions: ${Object.keys(FIELDS).join(', ')}.`);
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw unknownAction();
  const args = input as Record<string, unknown>;
  if (typeof args.action !== 'string' || !Object.hasOwn(FIELDS, args.action)) throw unknownAction();
  const action = args.action as keyof typeof FIELDS;
  const keys: readonly string[] = FIELDS[action];
  const takes = keys.length ? `${action} takes: ${keys.join(', ')}.` : `${action} takes no other fields.`;
  for (const [key, value] of Object.entries(args)) {
    if (key === 'action') continue;
    if (!keys.includes(key)) throw refuse(takes);
    if (key === 'part') {
      if (!/^[1-9]\d{0,5}$/u.test(String(value))) throw refuse('part must be a whole number from 1.');
      continue;
    }
    if (key === 'source') {
      if (!/^(?:true|false)$/u.test(String(value))) throw refuse('source must be true or false.');
      continue;
    }
    // An empty replacement takes the passage out.
    if (key === 'replace' && value === '') continue;
    if (typeof value !== 'string' || !value.trim() || value.length > 16_000) throw refuse(`${key} must be text of 1 to 16,000 characters.`);
  }
  function required(key: string): string {
    const value = args[key];
    if (typeof value !== 'string' || !value) throw refuse(`${key} is missing. ${takes}`);
    return value;
  }
  const id = () => {
    const value = required('id');
    if (!/^[\w-]+(?:[./][\w-]+)*$/u.test(value)) throw refuse('Use the exact id that the list or the task returned.');
    return encodeURIComponent(value);
  };
  /** A path as the agent wrote it, in the one spelling the checks know. Each part is still checked. */
  const gamePath = (key: string) => required(key).replaceAll('\\', '/').replace(/^(?:\.\/)+/u, '');
  const image = async (key: string) => {
    const value = gamePath(key);
    if (!IMAGE.test(value) || !(await entry(host.project, value)).stat.isFile()) throw refuse(`${key} must be a png, webp or jpg inside this game folder.`);
    return value;
  };
  const project = '/api/projects/' + encodeURIComponent(host.projectId);
  async function api(route: string, method = 'GET', body?: Record<string, unknown>) {
    const response = await host.request(host.base + route, {
      method, redirect: 'error', signal: AbortSignal.timeout(45_000),
      headers: { authorization: 'Bearer ' + host.token, 'content-type': 'application/json', origin: new URL(host.base).origin },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { text: (await response.text()).slice(0, 16_384), isError: !response.ok, status: response.status };
  }
  /**
   * The daemon answers as soon as it has progress past `since`. Asking from 0 every time got the
   * same old line back at once, and an agent waiting in a loop made thousands of calls.
   */
  async function waitForTask(route: string) {
    const until = Date.now() + WAIT_MS;
    let since = 0;
    for (;;) {
      const answer = await api(route, 'POST', { since, timeoutMs: Math.max(until - Date.now(), 0) });
      const task = answer.isError ? null : snapshot(answer.text);
      if (!task || (task.status !== 'running' && task.status !== 'queued') || Date.now() >= until) return answer;
      since = Number(task.nextSince) || 0;
    }
  }
  if ((action === 'read' || action === 'list') && typeof args.path === 'string' && OWN_NOTES.test(args.path)) {
    return { text: OWN_NOTES_ANSWER, isError: false };
  }
  switch (action) {
    case 'list': {
      const folder = args.path === undefined ? '' : gamePath('path');
      if (folder.split('/')[0] === SKILLS_CWD_ALIAS) throw unlistedSkill();
      return { text: await listFolder(host.project, folder), isError: false };
    }
    case 'read': {
      const file = gamePath('path');
      const reading = { part: Number(args.part ?? 1), asWritten: String(args.source) === 'true' };
      return {
        text: file.split('/')[0] === SKILLS_CWD_ALIAS ? await readSkill(host.skills, file, reading)
          : await readText(host.project, file, reading, file === GAME_PLAN_FILE ? PLAN_FILE_PART : FILE_PART),
        isError: false,
      };
    }
    case 'styles': return api('/api/styles');
    case 'styleInfo': return api('/api/styles/' + id());
    case 'styleGet': return api(project + '/art-style');
    case 'styleSet': return api(project + '/art-style', 'PUT', { styleId: required('id') });
    case 'styleReference': return api(project + '/style-reference', 'PUT', { path: await image('path') });
    case 'recipes': return api('/api/recipes');
    case 'recipeInfo': return api('/api/recipes/' + id());
    case 'content': return api(project + '/game/content');
    case 'planEdit': {
      const find = required('find');
      if (args.replace === undefined) throw refuse(`replace is missing. ${takes} An empty replace takes the passage out.`);
      return api(project + '/game-plan/edit', 'POST', { find, replace: args.replace });
    }
    case 'look': {
      const file = path.join(host.project, await image('path'));
      const question = required('question');
      const answer = await api('/api/tools/look', 'POST', { path: file, question });
      // This agent is not the OpenPixo-credits one, which cannot see pictures, so it looks for itself.
      // Any other 409 is that agent's own run having ended, and says why.
      if (answer.status !== 409 || !/"code":\s*"CONFLICT"/u.test(answer.text)) return answer;
      return { picture: await picture(file), text: `This is ${args.path}. Check it yourself: ${question}`, isError: false };
    }
    case 'wait': return waitForTask('/api/media/tasks/' + id() + '/wait');
    case 'concept': {
      const output = gamePath('path');
      if (!/^concept\/[a-z0-9][a-z0-9_-]{0,99}\.png$/u.test(output) || !visible(path.basename(output))) {
        throw refuse('Save the sample as concept/name.png. The name takes lowercase letters, numbers, - and _.');
      }
      if (await lstat(path.join(host.project, 'concept')).catch(missing)) {
        if (!(await entry(host.project, 'concept')).stat.isDirectory()) throw outside();
        if (await lstat(path.join(host.project, output)).catch(missing)) throw refuse('That sample already exists. Use a new name in concept/.');
      }
      return api('/api/tools/media/generate', 'POST', {
        surface: 'image', output, model: required('model'), prompt: required('prompt'),
        aspect: args.aspect, resolution: args.resolution, styleId: args.styleId === 'none' ? null : args.styleId,
        ...(args.image ? { image: await image('image') } : {}),
      });
    }
  }
}

function snapshot(text: string): { status?: unknown; nextSince?: unknown } | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function missing(error: NodeJS.ErrnoException): null {
  if (error.code === 'ENOENT') return null;
  throw error;
}

export async function handlePlanRequest(request: JsonRpcRequest, host: PlanHost) {
  const rpc = { jsonrpc: '2.0', id: request.id ?? null };
  if (typeof request.method === 'string' && request.method.startsWith('notifications/')) return;
  if (request.method === 'initialize') return { ...rpc, result: {
    protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'pixo_plan', version: '1.0.0' },
  } };
  if (request.method === 'ping') return { ...rpc, result: {} };
  if (request.method === 'tools/list') return { ...rpc, result: { tools: [PLAN_TOOL] } };
  if (request.method !== 'tools/call' || request.params?.name !== 'plan') {
    return { ...rpc, error: { code: -32601, message: 'Unknown planning tool.' } };
  }
  try {
    const { text, isError, picture: seen } = await plan(request.params.arguments, host);
    return { ...rpc, result: { content: [...(seen ? [{ type: 'image', ...seen }] : []), { type: 'text', text }], isError } };
  } catch (error) {
    // Never expose filesystem or transport exception text to the agent.
    const message = error instanceof PlanRefusal ? error.message
      : (error as { name?: unknown } | null)?.name === 'TimeoutError' ? 'That took too long. If a picture was being made, check it with wait or list concept before asking again.'
        : UNEXPLAINED;
    return { ...rpc, error: { code: -32000, message } };
  }
}

/** Reads what `planSkillsFile` (`read-only-turn.ts`) wrote for this run. */
export function planSkillFolders(file: string): ReadonlyMap<string, string> {
  return new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>));
}

export function runPlanMcpServer() {
  const { PIXO_PROJECT_ID: projectId, PIXO_PROJECT_DIR: project, PIXO_TOOL_TOKEN: token, PIXO_DAEMON_URL: url, PIXO_PLAN_SKILLS: skillsFile } = process.env;
  if (!projectId || !project || !token || !url) throw new Error('A project run is required.');
  const base = new URL(url);
  if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('The planning server talks to the local OpenPixo only.');
  const skills = skillsFile ? planSkillFolders(skillsFile) : new Map<string, string>();
  return runStdioTools(request => handlePlanRequest(request, { projectId, project, token, base: base.origin, skills, request: fetch }));
}
