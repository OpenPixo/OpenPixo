import { lstat, open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { runStdioTools, type JsonRpcRequest } from './approvals-mcp-server.js';

type PlanHost = {
  project: string;
  projectId: string;
  token: string;
  base: string;
  request: (url: string, init: RequestInit) => Promise<Response>;
};

const FIELDS = {
  list: ['path'], read: ['path'], concept: ['path', 'model', 'prompt', 'aspect', 'resolution', 'styleId', 'image'],
  wait: ['id'], look: ['path', 'question'], styles: [], styleInfo: ['id'], styleGet: [],
  styleSet: ['id'], styleReference: ['path'], recipes: [], recipeInfo: ['id'], content: [],
} as const;

const PLAN_TOOL = {
  name: 'plan',
  description: 'Inspect this game or make a style sample. list/read use relative paths. concept needs model, prompt and a new concept/name.png path. Use wait with the returned task id and look with path and question. styleReference records a sample for manual guidance only. Use id for styleSet, styleInfo or recipeInfo.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: Object.keys(FIELDS) },
      ...Object.fromEntries([...new Set(Object.values(FIELDS).flat())].map(name => [name, { type: 'string' }])),
    },
    required: ['action'],
    additionalProperties: false,
  },
};

const invalid = () => new Error('Invalid planning operation or project path.');
const visible = (part: string) => Boolean(part && !/^[.-]|[. ]$|[\\/:*?"<>|\x00-\x1f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part));

/** No absolute paths, hidden segments, linked files, alternate streams or Windows short-name aliases. */
async function entry(root: string, relative: string) {
  const parts = relative === '' ? [] : relative.split('/');
  if (!parts.every(visible) || parts.length > 40) throw invalid();
  const canonicalRoot = await realpath(root);
  let file = canonicalRoot;
  for (const part of parts) {
    file = path.join(file, part);
    if ((await lstat(file)).isSymbolicLink()) throw invalid();
  }
  const resolved = await realpath(file);
  if (path.relative(file, resolved) !== '') throw invalid();
  const stat = await lstat(resolved);
  if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) throw invalid();
  return { file: resolved, stat };
}

async function inspect(project: string, relative: string, list: boolean): Promise<string> {
  const { file, stat } = await entry(project, relative);
  if (list && stat.isDirectory()) {
    const names: string[] = [];
    for await (const item of await opendir(file)) {
      if (visible(item.name) && (item.isDirectory() || item.isFile())) names.push(item.name + (item.isDirectory() ? '/' : ''));
      if (names.length === 200) break;
    }
    return names.sort().join('\n');
  }
  if (list || !stat.isFile()) throw invalid();
  const handle = await open(file, 'r');
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== stat.dev || opened.ino !== stat.ino) throw invalid();
    const buffer = Buffer.alloc(16 * 1024);
    const { bytesRead } = await handle.read(buffer);
    if (buffer.subarray(0, bytesRead).includes(0)) throw invalid();
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function plan(input: unknown, host: PlanHost) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
  const args = input as Record<string, unknown>;
  if (typeof args.action !== 'string' || !Object.hasOwn(FIELDS, args.action)) throw invalid();
  const action = args.action as keyof typeof FIELDS;
  const keys: readonly string[] = FIELDS[action];
  for (const [key, value] of Object.entries(args)) {
    if (key === 'action') continue;
    if (!keys.includes(key) || typeof value !== 'string' || !value.trim() || value.length > 16_000) throw invalid();
  }
  function required(key: string): string {
    const value = args[key];
    if (typeof value !== 'string' || !value) throw invalid();
    return value;
  }
  const id = () => {
    const value = required('id');
    if (!/^[\w-]+(?:[./][\w-]+)*$/u.test(value)) throw invalid();
    return encodeURIComponent(value);
  };
  const image = async (key: string) => {
    const value = required(key);
    if (!/\.(png|webp|jpe?g)$/iu.test(value) || !(await entry(host.project, value)).stat.isFile()) throw invalid();
    return value;
  };
  const project = '/api/projects/' + encodeURIComponent(host.projectId);
  async function api(route: string, method = 'GET', body?: Record<string, unknown>) {
    const response = await host.request(host.base + route, {
      method, redirect: 'error', signal: AbortSignal.timeout(45_000),
      headers: { authorization: 'Bearer ' + host.token, 'content-type': 'application/json', origin: new URL(host.base).origin },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { text: (await response.text()).slice(0, 16_384), isError: !response.ok };
  }
  switch (action) {
    case 'list':
    case 'read':
      return { text: await inspect(host.project, action === 'list' && args.path === undefined ? '' : required('path'), action === 'list'), isError: false };
    case 'styles': return api('/api/styles');
    case 'styleInfo': return api('/api/styles/' + id());
    case 'styleGet': return api(project + '/art-style');
    case 'styleSet': return api(project + '/art-style', 'PUT', { styleId: required('id') });
    case 'styleReference': return api(project + '/style-reference', 'PUT', { path: await image('path') });
    case 'recipes': return api('/api/recipes');
    case 'recipeInfo': return api('/api/recipes/' + id());
    case 'content': return api(project + '/game/content');
    case 'look': return api('/api/tools/look', 'POST', { path: path.join(host.project, await image('path')), question: required('question') });
    case 'wait': return api('/api/media/tasks/' + id() + '/wait', 'POST', { since: 0, timeoutMs: 10_000 });
    case 'concept': {
      const output = required('path');
      if (!/^concept\/[a-z0-9][a-z0-9_-]{0,99}\.png$/u.test(output) || !visible(path.basename(output))) throw invalid();
      if (await lstat(path.join(host.project, 'concept')).catch(missing)) {
        if (!(await entry(host.project, 'concept')).stat.isDirectory() || await lstat(path.join(host.project, output)).catch(missing)) throw invalid();
      }
      return api('/api/tools/media/generate', 'POST', {
        surface: 'image', output, model: required('model'), prompt: required('prompt'),
        aspect: args.aspect, resolution: args.resolution, styleId: args.styleId === 'none' ? null : args.styleId,
        ...(args.image ? { image: await image('image') } : {}),
      });
    }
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
    const { text, isError } = await plan(request.params.arguments, host);
    return { ...rpc, result: { content: [{ type: 'text', text }], isError } };
  } catch {
    // Never expose filesystem or transport exception text to the agent.
    return { ...rpc, error: { code: -32000, message: 'Check the planning action and project path. If a generation timed out, check its status before retrying.' } };
  }
}

export function runPlanMcpServer() {
  const { PIXO_PROJECT_ID: projectId, PIXO_PROJECT_DIR: project, PIXO_TOOL_TOKEN: token, PIXO_DAEMON_URL: url } = process.env;
  if (!projectId || !project || !token || !url) throw new Error('A project run is required.');
  const base = new URL(url);
  if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw invalid();
  return runStdioTools(request => handlePlanRequest(request, { projectId, project, token, base: base.origin, request: fetch }));
}
