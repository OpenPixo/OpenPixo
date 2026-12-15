/**
 * Test double for the OS confirmation dialog in an isolated Playwright daemon.
 * Allow bootstrap settings and managed project seeds in this worker only.
 * A run must select the worker's exact fake executable in the settings fixture.
 * The real origin, caller, agent and active-run checks still run.
 */
import { register, type ResolveHook } from 'node:module';
import { dirname, join } from 'node:path';
import { isMainThread } from 'node:worker_threads';

const data = process.env.PIXO_DATA_DIR?.replaceAll('\\', '/');
const run = process.env.PIXO_E2E_RUN_NAMESPACE;
const fixture = !!run && !!data?.includes(`/.tmp/e2e/${run}-w`) && data.endsWith('/scratch/data')
  && process.argv.some(arg => arg.replaceAll('\\', '/').endsWith('/apps/daemon/src/sidecar/index.ts'));

if (isMainThread && fixture) register(import.meta.url);

export const resolve: ResolveHook = async (specifier, context, next) => {
  // tsx may already have mapped the .js import to the .ts source URL.
  if (/\/confirm-native-action\.[jt]s$/.test(specifier) && context.parentURL?.endsWith('/http/user-approval.ts')) {
    return { shortCircuit: true, url: import.meta.url };
  }
  return next(specifier, context);
};

export function createProjectFixtureConfirmation(fakeRoot?: string) {
  const projects = new Set<string>();
  let selectedFake: string | undefined;
  function observeSettings(body: Record<string, unknown>) {
    if (!('agentCliEnv' in body)) {
      if ('agentId' in body && body.agentId !== selectedFake) selectedFake = undefined;
      return;
    }
    selectedFake = undefined;
    const { agentId, agentCliEnv } = body;
    if (!fakeRoot || typeof agentId !== 'string' || !['codex', 'claude', 'opencode'].includes(agentId)
      || !agentCliEnv || typeof agentCliEnv !== 'object') return;
    const config = (agentCliEnv as Record<string, unknown>)[agentId];
    if (!config || typeof config !== 'object') return;
    const exe = (config as Record<string, unknown>)[agentId.toUpperCase() + '_BIN'];
    const expected = join(fakeRoot, agentId + '-e2e.' + (process.platform === 'win32' ? 'cmd' : 'cjs'));
    if (exe === expected) selectedFake = agentId;
  }
  return async (
    scope: { action: string; projectId: string | null },
    method: string,
    body?: Record<string, unknown>,
  ): Promise<boolean> => {
    if (scope.action === 'settings-change') {
      if (method !== 'PUT') return false;
      observeSettings(body ?? {});
      return true;
    }
    const metadata = body?.metadata;
    if (body?.projectLocationId != null || (metadata && typeof metadata === 'object'
      && ('baseDir' in metadata || 'originalBaseDir' in metadata || 'importedFrom' in metadata))) return false;
    if (scope.action === 'project-create' && method === 'POST' && typeof body?.id === 'string') {
      projects.add(body.id);
      return true;
    }
    if (!scope.projectId || !projects.has(scope.projectId)) return false;
    if (scope.action === 'agent-start') {
      return method === 'POST' && !!selectedFake && body?.projectId === scope.projectId && body.agentId === selectedFake;
    }
    return ['project-write', 'project-delete-file', 'project-change', 'project-delete'].includes(scope.action);
  };
}

export const confirmNativeAction = fixture
  ? createProjectFixtureConfirmation(join(dirname(data!), 'fake-agent-runtimes'))
  : async () => false;
