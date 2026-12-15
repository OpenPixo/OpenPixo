/**
 * Test-only OS dialog and desktop key fixtures for a disposable Vitest daemon.
 * Keep request parsing, origin, grants, signatures, replay and run checks real.
 * Nothing in the product loads this module or interprets its environment.
 */
import { register, type ResolveHook } from 'node:module';
import { basename, dirname, join, resolve as absolute } from 'node:path';
import { isMainThread } from 'node:worker_threads';

export type ConsentMode = 'dialog' | 'dialog-artifact' | 'parallel-dialog' | 'sandbox' | 'workspace' | 'projects' | 'render' | 'inspect' | 'plugin';
type Scope = { action: string; projectId: string | null };

export function fixtureTarget(env: NodeJS.ProcessEnv, argv: string[]): boolean {
  const root = env.PIXO_TEST_CONSENT_ROOT;
  const data = env.PIXO_TEST_CONSENT_DATA;
  if (!root || !data || !/\/\.tmp\/e2e\/e2e-[^/]+\/scratch$/.test(absolute(root).replaceAll('\\', '/'))) return false;
  if (env.CODEX_HOME !== join(root, 'codex-home') || env.PIXO_DATA_DIR !== data) return false;
  // Two restart tests share a temporary data root across independent suites.
  if (data !== join(root, 'data') && !(basename(data) === 'daemon-data'
    && /^pixo-(?:leftover-agent-reap-e2e|run-list-restart-e2e)-[a-zA-Z0-9]+$/.test(basename(dirname(data))))) return false;
  return argv[1]?.replaceAll('\\', '/').endsWith('/apps/daemon/src/sidecar/index.ts') === true;
}

export function createFixtureConfirmation(mode: string | undefined, root: string, games?: string) {
  const projects = new Set<string>();
  return async ({ action, projectId }: Scope, method: string, body: Record<string, unknown> = {}): Promise<boolean> => {
    if (mode === 'plugin') {
      return method === 'POST' && action === 'extension-install' && typeof body.source === 'string'
        && absolute(root, '../../../..', body.source) === join(root, 'plugin-source');
    }
    if (action === 'settings-change') return ['workspace', 'dialog', 'dialog-artifact', 'parallel-dialog', 'sandbox', 'inspect'].includes(mode ?? '') && method === 'PUT';
    if (mode === 'sandbox' && action === 'mcp-config-change') return method === 'PUT';
    if (mode === 'workspace') {
      if (action === 'project-import') {
        const prefix = basename(dirname(root)) + '-games-';
        return !!games && basename(games).startsWith(prefix) && method === 'POST'
          && [join(games, 'game'), join(games, 'second-game')].includes(String(body.baseDir));
      }
      return action === 'project-extensions-change' && !!projectId && (method === 'POST' || method === 'DELETE');
    }
    if (action === 'project-create' && method === 'POST' && ['projects', 'dialog', 'dialog-artifact', 'parallel-dialog', 'sandbox', 'inspect', 'render'].includes(mode ?? '')) {
      if (body.projectLocationId != null || body.baseDir != null) return false;
      const meta = body.metadata;
      if (meta && typeof meta === 'object' && ('baseDir' in meta || 'originalBaseDir' in meta || 'importedFrom' in meta)) return false;
      if (mode === 'render' && !/^hyperframes-render-\d+$/.test(String(body.id))) return false;
      if (typeof body.id === 'string') projects.add(body.id);
      return true;
    }
    if (!projectId) return false;
    if (mode === 'projects') return (action === 'project-duplicate' && method === 'POST') || (action === 'project-change' && method === 'PATCH');
    if (!projects.has(projectId) || method !== 'POST') return false;
    if (mode === 'inspect') return action === 'project-write' && body.name === 'index.html';
    if (mode === 'sandbox') return action === 'agent-start' && body.agentId === 'opencode';
    if (mode === 'dialog-artifact' && action === 'project-write') return body.name === 'real-daemon-smoke.html';
    if (mode === 'dialog' || mode === 'dialog-artifact') return action === 'agent-start' && ['codex', 'claude'].includes(String(body.agentId));
    return mode === 'render' && action === 'media-generate' && body.model === 'hyperframes-html' && body.surface === 'video';
  };
}

const fixture = isMainThread && fixtureTarget(process.env, process.argv);
const key = fixture && process.env.PIXO_TEST_RUN_KEY ? Buffer.from(process.env.PIXO_TEST_RUN_KEY, 'hex') : null;
if (fixture) {
  delete process.env.PIXO_TEST_RUN_KEY;
  register(import.meta.url);
}

// Only the approval verifier sees the simulated desktop peer. The signed keys
// are per-suite and never enter the agent environment or a persistent config.
export const getDesktopAuthSecret = () => key;
export const confirmNativeAction = fixture
  ? createFixtureConfirmation(process.env.PIXO_TEST_CONSENT_MODE, process.env.PIXO_TEST_CONSENT_ROOT!, process.env.PIXO_TEST_GAME_ROOT)
  : async () => false;

export const resolve: ResolveHook = async (specifier, context, next) => {
  if (context.parentURL?.endsWith('/apps/daemon/src/http/user-approval.ts')
    && /\/(?:confirm-native-action|desktop-auth)\.[jt]s$/.test(specifier)) {
    return { shortCircuit: true, url: import.meta.url };
  }
  return next(specifier, context);
};
