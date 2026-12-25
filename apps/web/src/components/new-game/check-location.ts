import type { CheckGameTargetRequest } from '@openpixo/contracts';
import { authorizeHostGameParent } from '@openpixo/host';
import { checkGameTarget } from '../../state/game-templates';

/** How many numbered names to try before asking the user for one. */
const LAST_NUMBER = 99;

/**
 * Preflight and immediate submit must use the same folder and its matching grant.
 * With `numbered` (a name the user did not type) a taken name moves on to "name-2", "name-3"…
 */
export async function checkLocation(
  input: CheckGameTargetRequest,
  options: { token?: string; hostMode: boolean; renew: boolean; createDefault: boolean; numbered?: boolean },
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
  for (let number = 2; options.numbered && result.status === 'exists' && number <= LAST_NUMBER; number += 1) {
    signal?.throwIfAborted();
    target = { ...target, name: `${input.name}-${number}` };
    result = await check();
  }
  return { target, token, result };
}
