import {
  MOTION_API_ERROR_CODES,
  type EngineProfileResponse, type GameEngineId, type InstalledMotionCharacter, type MotionApiErrorCode, type MotionCharacter, type MotionCharactersResponse, type MotionJob, type MotionPortrait, type MotionRigMode, type MotionStatus, type UserApprovalAction,
} from '@openpixo/contracts';
import { createCharacterService } from './character-service';
import { fetchAsUser } from './user-approval';

/** Daemon client for moving characters (Pixo Motion). The daemon is the only one that talks to the cloud. */
export class MotionRequestError extends Error {
  constructor(message: string, readonly code: MotionApiErrorCode | null, readonly status: number) {
    super(message);
    this.name = 'MotionRequestError';
  }
}

const KNOWN = new Set<string>(MOTION_API_ERROR_CODES);
export const motionErrorCode = (error: unknown): MotionApiErrorCode | null => error instanceof MotionRequestError ? error.code : null;

/** `approval`: one of the user's own actions (`fetchAsUser`). */
async function send(url: string, method: string, body?: unknown, approval?: UserApprovalAction, signal?: AbortSignal): Promise<Response> {
  let response: Response;
  const form = body instanceof FormData;
  try {
    const init: RequestInit = { method, cache: 'no-store', ...(signal ? { signal } : {}), headers: body === undefined || form ? {} : { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : form ? { body } : { body: JSON.stringify(body) }) };
    response = approval ? await fetchAsUser({ action: approval, projectId: null }, url, init) : await fetch(url, init);
  } catch {
    throw new MotionRequestError('The daemon could not be reached.', null, 0);
  }
  if (response.ok) return response;
  const data = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null, code = data?.error?.code;
  throw new MotionRequestError(data?.error?.message ?? `Request failed (${response.status})`, code && KNOWN.has(code) ? code as MotionApiErrorCode : null, response.status);
}
const json = async <T>(url: string, method = 'GET', body?: unknown, approval?: UserApprovalAction): Promise<T> => await (await send(url, method, body, approval)).json() as T;
const of = (id: string): string => `/api/motion/characters/${encodeURIComponent(id)}`;

export const fetchMotionStatus = (): Promise<MotionStatus> => json('/api/motion/service');
export const fetchMotionCharacters = async (signal?: AbortSignal): Promise<MotionCharactersResponse> =>
  (await send('/api/motion/characters', 'GET', undefined, undefined, signal)).json();
export const fetchMotionCharacter = (id: string): Promise<MotionCharacter> => json(of(id));
/** `expectedCredits`, here and below: the price on the button. Another price is refused and nothing is charged. */
type AgreedPrice = number | null;
/** Paid per portrait, within the daily limit. The same request id again answers the same portrait. */
export function paintPortrait(text: string, picture: File | null, requestId: string, expectedCredits: AgreedPrice, mode?: MotionRigMode): Promise<MotionPortrait> {
  const form = new FormData();
  form.append('text', text);
  form.append('requestId', requestId);
  if (expectedCredits !== null) form.append('expectedCredits', String(expectedCredits));
  if (mode) form.append('mode', mode);
  if (picture) form.append('picture', picture, picture.name || 'picture');
  return json('/api/motion/portraits', 'POST', form, 'motion-portrait');
}
export const fetchPortrait = (id: string): Promise<MotionPortrait> => json(`/api/motion/portraits/${encodeURIComponent(id)}`);
/** Spends credits. The same request id again answers the same job. */
export const orderMotion = (portraitId: string, name: string, requestId: string, expectedCredits: AgreedPrice): Promise<MotionJob> =>
  json('/api/motion/jobs', 'POST', { portraitId, name, requestId, ...(expectedCredits === null ? {} : { expectedCredits }) }, 'motion-order');
/** Spends credits directly to animate an uploaded illustration without changing its pose. */
export function orderLivingCg(opts: { name: string; picture: File; removeUi: boolean; hairBangs: boolean; parallax: boolean; requestId: string; expectedCredits: AgreedPrice }): Promise<MotionJob> {
  const form = new FormData();
  form.append('name', opts.name);
  form.append('requestId', opts.requestId);
  if (opts.expectedCredits !== null) form.append('expectedCredits', String(opts.expectedCredits));
  form.append('removeUi', String(opts.removeUi));
  form.append('hairBangs', String(opts.hairBangs));
  form.append('parallax', String(opts.parallax));
  form.append('picture', opts.picture, opts.picture.name || 'illustration');
  return json('/api/motion/living-cg', 'POST', form, 'motion-living-cg');
}
export const fetchMotionJob = (id: string): Promise<MotionJob> => json(`/api/motion/jobs/${encodeURIComponent(id)}`);
export const renameMotion = (id: string, name: string): Promise<MotionCharacter> => json(of(id), 'PATCH', { name }, 'motion-manage');
export const deleteMotion = (id: string): Promise<unknown> => json(of(id), 'DELETE', undefined, 'motion-manage');
export const installMotion = (id: string, projectId: string): Promise<InstalledMotionCharacter> => json(`${of(id)}/install`, 'POST', { projectId });
/** What a game is made with; null when that cannot be told. */
export const fetchGameEngine = async (projectId: string, signal?: AbortSignal): Promise<GameEngineId | null> => {
  try { return (await (await send(`/api/projects/${encodeURIComponent(projectId)}/engine`, 'GET', undefined, undefined, signal)).json() as EngineProfileResponse).profile.engine; } catch { return null; }
};
export const dropMotionSuggestion = (id: string): Promise<unknown> => json(`/api/motion/suggestions/${encodeURIComponent(id)}`, 'DELETE', undefined, 'motion-manage');
/** The finished file, as bytes for the player. */
export const fetchMotionFile = async (id: string): Promise<ArrayBuffer> => await (await send(`${of(id)}/file`, 'GET')).arrayBuffer();

export const portraitPicture = (id: string): string => `/api/motion/portraits/${encodeURIComponent(id)}/picture`;
export const motionPoster = (id: string): string => `${of(id)}/poster`;
export const motionDownload = (id: string): string => `${of(id)}/file?download=1`;
/** The player the games get, served by the daemon so the page has no copy of its own. */
export const MOTION_PLAYER_URL = '/api/motion/player.js';

/** Whether this build has moving characters, for everything that shows or hides the page. */
export const { refresh: refreshMotionStatus, useStatus: useMotionStatus } = createCharacterService(fetchMotionStatus);
