/**
 * Test double for the OS confirmation dialog in an isolated Playwright daemon.
 * Allow bootstrap settings and managed project seeds in this worker only.
 * The real origin, caller, agent and active-run checks still run.
 */
import { register, type ResolveHook } from 'node:module';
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

export function createProjectFixtureConfirmation() {
  const projects = new Set<string>();
  return async (
    scope: { action: string; projectId: string | null },
    method: string,
    body?: Record<string, unknown>,
  ): Promise<boolean> => {
    if (scope.action === 'settings-change') return method === 'PUT';
    const metadata = body?.metadata;
    if (body?.projectLocationId != null || (metadata && typeof metadata === 'object'
      && ('baseDir' in metadata || 'originalBaseDir' in metadata || 'importedFrom' in metadata))) return false;
    if (scope.action === 'project-create' && method === 'POST' && typeof body?.id === 'string') {
      projects.add(body.id);
      return true;
    }
    if (!scope.projectId || !projects.has(scope.projectId)) return false;
    return ['project-write', 'project-delete-file', 'project-change', 'project-delete'].includes(scope.action);
  };
}

export const confirmNativeAction = fixture ? createProjectFixtureConfirmation() : async () => false;
