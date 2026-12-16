import type { CheckGameTargetRequest } from '@openpixo/contracts';
import { authorizeHostGameParent } from '@openpixo/host';
import { checkGameTarget } from '../../state/game-templates';

/** Preflight and immediate submit must use the same folder and its matching grant. */
export async function checkLocation(
  input: CheckGameTargetRequest,
  options: { token?: string; hostMode: boolean; renew: boolean; createDefault: boolean },
  signal?: AbortSignal,
) {
  let target = input;
  let token = options.token;
  const check = () => checkGameTarget(target, token, signal);
  async function authorize() {
    const grant = await authorizeHostGameParent(target.parentDir).catch(() => null);
    signal?.throwIfAborted();
    if (!grant?.ok) return false;
    target = { ...target, parentDir: grant.baseDir };
    token = grant.token;
    return true;
  }

  let result = await check();
  signal?.throwIfAborted();
  if (result.status === 'picker-required' && options.hostMode && options.renew && await authorize()) {
    result = await check();
    signal?.throwIfAborted();
  }
  if (result.reasonCode === 'PARENT_NOT_FOUND' && options.createDefault && !target.createParent) {
    if (!options.hostMode || token || await authorize()) {
      target = { ...target, createParent: true };
      result = await check();
    }
  }
  return { target, token, result };
}
