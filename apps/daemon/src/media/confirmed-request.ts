import { createHash } from 'node:crypto';
import {
  hostedResolution, isOpenPixoModel3dService, OPENPIXO_MODEL3D_PROMPT, resolveImageOutputSize,
  type OpenPixoGenerationAspect, type OpenPixoGenerationParams, type OpenPixoGenerationQuote,
} from '@openpixo/contracts';
import { AccountError } from '../account/errors.js';
import type { ImageRef } from './index.js';
import { hostedAudioKind, hostedAudioParams, hostedModelSurface } from './models.js';
import type { ImageSheetPlan } from './image-sheet.js';

interface DirectRequest {
  prompt?: unknown; resolution?: unknown; aspect?: unknown; width?: unknown; height?: unknown; count?: unknown;
  background?: unknown; style?: unknown; duration?: unknown; voice?: unknown; output?: unknown;
}

/** The same cloud arguments and ordered image bytes price and start a direct request. */
export function directHostedRequest(projectId: string, root: string, service: string, body: DirectRequest,
  refs: readonly ImageRef[], sheet: ImageSheetPlan | null) {
  const surface = hostedModelSurface(service);
  const audio = hostedAudioKind(service);
  if (body.count !== undefined && body.count !== 1) throw new AccountError('GENERATION_PARAMS_INVALID');
  if ((audio && refs.length > 0) || (surface !== 'image' && (sheet || body.width !== undefined || body.height !== undefined))) {
    throw new AccountError('GENERATION_PARAMS_INVALID');
  }
  const prompt = isOpenPixoModel3dService(service) ? OPENPIXO_MODEL3D_PROMPT : body.prompt;
  if (typeof prompt !== 'string' || !prompt.trim()) throw new AccountError('GENERATION_PARAMS_INVALID');
  const params: OpenPixoGenerationParams = { prompt };
  if (audio) Object.assign(params, hostedAudioParams(audio, body));
  if (surface === 'image') {
    const size = resolveImageOutputSize({ width: body.width, height: body.height, aspect: body.aspect });
    const aspect = size?.aspect ?? body.aspect;
    if (aspect) params.aspect = aspect as OpenPixoGenerationAspect;
    const resolution = hostedResolution(body.resolution);
    if (resolution) params.resolution = resolution;
    if (typeof body.style === 'string' && body.style) params.style = body.style;
  }
  const images = refs.map(ref => [ref.path, createHash('sha256').update(ref.dataUrl).digest('hex')]);
  const key = createHash('sha256').update(JSON.stringify([projectId, root, service, params, images,
    body.width, body.height, body.background, sheet])).digest('hex');
  return { key, params, output: typeof body.output === 'string' ? body.output : null };
}

type DirectPlan = ReturnType<typeof directHostedRequest>;
interface HeldRequest {
  key: string;
  output: string | null;
  expires: number;
  affordable: boolean;
  requestId?: string;
}

/** Bind project and bytes before re-uploading. The cloud remains authoritative for payment. */
export class ProjectMediaQuotes {
  private readonly held = new Map<string, HeldRequest>();

  remember(request: DirectPlan, quote: OpenPixoGenerationQuote): void {
    const now = Date.now();
    for (const [id, item] of this.held) if (item.expires + (item.requestId ? 3_600_000 : 0) <= now) this.held.delete(id);
    this.held.set(quote.quoteId, { key: request.key, output: request.output,
      expires: Date.parse(quote.expiresAt) || now, affordable: quote.available >= quote.credits });
  }

  /** Claim once before dispatch. A retried request keeps its idempotency key and output. */
  confirm(request: DirectPlan, quoteId: string, requestId: string): void {
    const item = this.held.get(quoteId);
    if (!item || item.key !== request.key || ((item.requestId || item.output !== null) && request.output !== item.output)
      || (item.requestId && requestId !== item.requestId)) throw new AccountError('GENERATION_QUOTE_INVALID');
    if (Date.now() >= item.expires + (item.requestId ? 3_600_000 : 0)) throw new AccountError('GENERATION_QUOTE_EXPIRED');
    if (!item.affordable) throw new AccountError('INSUFFICIENT_CREDITS');
    item.requestId = requestId;
    item.output = request.output;
  }
}
