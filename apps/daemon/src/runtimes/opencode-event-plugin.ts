import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Generated runtime module, carried in the daemon bundle so packaged users do
// not need another CLI or an npm plugin install. No imports or provider hooks.
export const OPEN_CODE_EVENT_PLUGIN_SOURCE = String.raw`export default async function () {
  const seen = new Map();
  return { event: async (payload) => {
    try {
      const event = payload?.event;
      if (event?.type !== 'message.part.updated') return;
      const p = event.properties?.part;
      if (p?.type !== 'tool' || typeof p.sessionID !== 'string' || typeof p.callID !== 'string' || typeof p.tool !== 'string') return;
      const key = p.sessionID + ':' + p.callID;
      if (p.state?.status === 'completed' || p.state?.status === 'error') { seen.delete(key); return; }
      if (p.state?.status !== 'pending' && p.state?.status !== 'running') return;
      const input = p.state.input;
      const target = ['write', 'edit', 'read'].includes(p.tool) && typeof input?.filePath === 'string' ? input.filePath : undefined;
      const signature = p.tool + ':' + (target || '');
      if (seen.get(key) === signature) return;
      process.stdout.write(JSON.stringify({ type: 'pixo_opencode_tool', version: 1, sessionID: p.sessionID, callID: p.callID, tool: p.tool, path: target }) + '\n');
      seen.set(key, signature);
    } catch { /* Preview delivery cannot affect tool execution. */ }
  }};
}
`;

export function supportsOpenCodeEventPlugin(version: string | undefined): boolean {
  const match = /^1\.(\d+)\.(\d+)$/u.exec(version ?? '');
  return Boolean(match && (Number(match[1]) > 17 || (Number(match[1]) === 17 && Number(match[2]) >= 18)));
}

/** OpenCode waits for its own npm setup even for an import-free file plugin. */
function applyDependencyFetchDefaults(env: NodeJS.ProcessEnv): void {
  const defaults = { npm_config_fetch_retries: '0', npm_config_fetch_timeout: '10000' };
  for (const [key, value] of Object.entries(defaults)) {
    // npm accepts uppercase names too. Preserve explicit per-agent/shell env.
    if (!Object.keys(env).some(name => name.toLowerCase() === key && env[name] !== undefined)) env[key] = value;
  }
}

/** OpenCode's pure mode loads no plugins, so neither the previews nor the read-only guard. */
export function openCodePureMode(env: NodeJS.ProcessEnv): boolean {
  return /^(1|true)$/iu.test(env.OPENCODE_PURE ?? '');
}

/**
 * Write one generated plugin module under the daemon's data root, named by its content hash,
 * and return its path. Verified content is reused; a truncated or modified file is replaced
 * atomically, so concurrent launches never load partial JS.
 */
export async function stageOpenCodePluginModule(dataDir: string, name: string, source: string): Promise<string> {
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
  const dir = path.join(dataDir, 'agent-runtime', 'opencode', 'plugins');
  const file = path.join(dir, `${name}-${hash}.mjs`);
  if (await readFile(file, 'utf8').catch(() => null) !== source) {
    await mkdir(dir, { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, source, { flag: 'wx', mode: 0o600 });
      try {
        await rename(temporary, file);
      } catch (error) {
        // Windows refuses to replace a file another launch is renaming into place at the same
        // moment (EPERM). That launch wrote the same content; only a wrong file is a failure.
        if (await readFile(file, 'utf8').catch(() => null) !== source) throw error;
      }
    } finally {
      await rm(temporary, { force: true });
    }
  }
  return file;
}

/**
 * The child's config overlay, or null when it cannot take another plugin (not an object, or a
 * `plugin` value that is not a list). Throws on JSON OpenCode could not read either.
 */
export function openCodePluginOverlay(env: NodeJS.ProcessEnv): Record<string, unknown> | null {
  const config: unknown = env.OPENCODE_CONFIG_CONTENT ? JSON.parse(env.OPENCODE_CONFIG_CONTENT) : {};
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const overlay = config as Record<string, unknown>;
  if (overlay.plugin !== undefined && !Array.isArray(overlay.plugin)) return null;
  return overlay;
}

/**
 * List the staged module last in the child's plugins. OpenCode's overlay replaces the plugin
 * list of the user's own config content, so that list is carried over first.
 */
export function addOpenCodePlugin(
  env: NodeJS.ProcessEnv,
  overlay: Record<string, unknown>,
  file: string,
  inheritedConfigContent?: string,
): void {
  const inherited: unknown = inheritedConfigContent ? JSON.parse(inheritedConfigContent) : {};
  const inheritedPlugins = inherited && typeof inherited === 'object' && 'plugin' in inherited && Array.isArray(inherited.plugin)
    ? inherited.plugin : [];
  const plugins = Array.isArray(overlay.plugin) ? overlay.plugin : [];
  const href = pathToFileURL(file).href;
  env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
    ...overlay, plugin: [...new Set([...inheritedPlugins, ...plugins].filter(plugin => plugin !== href)), href],
  });
  applyDependencyFetchDefaults(env);
}

/** Mutates only this child's config overlay; dataDir is the daemon's resolved root. */
export async function applyOpenCodeEventPlugin(
  env: NodeJS.ProcessEnv,
  dataDir: string,
  version: string | undefined,
  inheritedConfigContent?: string,
): Promise<boolean> {
  if (!supportsOpenCodeEventPlugin(version) || openCodePureMode(env)) return false;
  const overlay = openCodePluginOverlay(env);
  if (!overlay) return false;
  // Parse the inherited content before writing anything, so malformed JSON leaves disk alone.
  if (inheritedConfigContent) JSON.parse(inheritedConfigContent);
  const file = await stageOpenCodePluginModule(dataDir, 'tool-events', OPEN_CODE_EVENT_PLUGIN_SOURCE);
  addOpenCodePlugin(env, overlay, file, inheritedConfigContent);
  return true;
}
