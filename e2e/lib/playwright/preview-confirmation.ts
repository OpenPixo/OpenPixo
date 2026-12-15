/**
 * Test double for the OS confirmation dialog in an isolated Playwright daemon.
 * Only the two preview seeds can create a project and write their own files.
 * The real origin, caller, agent and active-run checks still run.
 */
import { register } from 'node:module';
import { isMainThread } from 'node:worker_threads';

const data = process.env.PIXO_DATA_DIR?.replaceAll('\\', '/');
const run = process.env.PIXO_E2E_RUN_NAMESPACE;
const fixture = !!run && !!data?.includes(`/.tmp/e2e/${run}-w`) && data.endsWith('/scratch/data')
  && process.argv.some(arg => arg.replaceAll('\\', '/').endsWith('/apps/daemon/src/sidecar/index.ts'));

if (isMainThread && fixture) register(import.meta.url);

export async function resolve(specifier: string, context: { parentURL?: string }, next: Function) {
  if (specifier === './confirm-native-action.js' && context.parentURL?.endsWith('/http/user-approval.ts')) {
    return { shortCircuit: true, url: import.meta.url };
  }
  return next(specifier, context);
}

const seeds = new Map<string, Set<string>>();

export async function confirmNativeAction(
  scope: { action: string; projectId: string | null },
  method: string,
  body: Record<string, unknown>,
) {
  if (!fixture || method !== 'POST' || !body) return false;
  if (scope.action === 'project-create' && typeof body.id === 'string' && /^markdown-plan-\d+-[a-z0-9]+$/.test(body.id)) {
    const names = body.name === 'Preview isolation' ? ['isolation.html', 'other.html']
      : body.name === 'Worker isolation' ? ['powered.html', 'worker.js'] : [];
    if (!names.length || seeds.has(body.id)) return false;
    seeds.set(body.id, new Set(names));
    return true;
  }
  return scope.action === 'project-write' && typeof body.name === 'string'
    && seeds.get(scope.projectId ?? '')?.delete(body.name) === true;
}
