import { createHash, randomUUID } from 'node:crypto';
import {
  ART_APPROVAL_REQUIRED,
  ART_BUDGET_EXHAUSTED,
  gamePlanIsPending,
  isOpenPixoRemoveBgService,
  type ArtBudgetApproval,
  OPENPIXO_MODEL3D_PROMPT,
  OPENPIXO_REMOVE_BG_PROMPT,
  type OpenPixoGenerationAspect,
  type OpenPixoGenerationResolution,
  type OpenPixoGenerationService,
  parseOpenPixoResolution,
  type ProjectArtBudget,
  type ProjectMetadata,
} from '@openpixo/contracts';
import { AccountError, accountError } from '../account/errors.js';
import { promptForImagePlan, resolveProjectImageRefs, type ImageRef } from '../media/index.js';
import { planImageOutput } from '../media/image-output.js';
import { hostedAudioKind, hostedAudioParams } from '../media/models.js';
import type { HostedReferenceImage, OpenPixoHostedMedia } from '../media/openpixo-hosted.js';
import { approvalUsableBy, type ArtBudgetLedger } from './art-budget.js';

/** What the daemon decided to send to the cloud for one agent request. */
export interface AgentHostedRequest {
  quoteId: string;
  cloudRequestId: string;
  /** Recheck an initiating user's authority synchronously at the hosted job boundary. */
  beforeSubmit?: () => void;
  /** The exact prompt that was priced. */
  prompt: string;
  /** The exact aspect that was priced; absent when the request names none. */
  aspect?: OpenPixoGenerationAspect | undefined;
  /** The resolution that was priced; absent means `1k`. */
  resolution?: OpenPixoGenerationResolution | undefined;
  /** The exact voice and length that were priced, for audio. */
  style?: string | undefined;
  duration?: number | undefined;
  warnings: string[];
}

/** Nothing was spent or reserved, and this is why. */
export interface HostedRefusal { ok: false; status: number; code: string; message: string }

export type AgentHostedDecision = { ok: true; hosted: AgentHostedRequest; newCharge?: { credits: number; available: number } } | HostedRefusal;

export interface AgentHostedRequestInput {
  ledger: ArtBudgetLedger;
  hosted: Pick<OpenPixoHostedMedia, 'quote' | 'services'>;
  /** The project this token was granted, which alone decides whose budget applies. */
  grant: { projectId: string; runId?: string | null | undefined };
  projectId: string;
  metadata: ProjectMetadata | undefined;
  projectDir: string;
  /** Only the daemon prepares this ordered snapshot. Never take it from the request body. */
  resolvedImageRefs?: ImageRef[] | undefined;
  /** The project's isometric kit folder (`isoWorkDir`), so a `ref:` layout handle resolves as a reference. */
  workDir?: string | undefined;
  service: string;
  /** Absent means an image, as every request was before audio and 3D. */
  surface?: string | undefined;
  /** The prompt after the project's art style was merged in. Audio has no art style, and a 3D model no prompt. */
  prompt: unknown;
  pixelArt: boolean;
  /** Read for shape only. No quote, price or request id is ever taken from here. */
  body: { image?: unknown; images?: unknown; width?: unknown; height?: unknown; aspect?: unknown; resolution?: unknown; background?: unknown; voice?: unknown; duration?: unknown };
  /**
   * Tells apart requests that are meant to be separate images although they read the
   * same, like a recipe's candidates, so each gets its own charge and request id.
   */
  variant?: number | undefined;
}

const refuse = (status: number, code: string, message: string): HostedRefusal => ({ ok: false, status, code, message });

function fromCloud(error: unknown): HostedRefusal {
  // A bad path or format in `--image` is the caller's to fix, as on the quote route.
  if (error instanceof Error && !(error instanceof AccountError) && /--image/u.test(error.message)) {
    return refuse(400, 'GENERATION_PARAMS_INVALID', error.message);
  }
  const failure = accountError(error);
  return refuse(failure.status, failure.code, failure.message);
}

function exhausted(budget: ProjectArtBudget | null, asset: string, price?: number): HostedRefusal {
  const used = budget?.usedCredits ?? 0;
  const limit = budget?.limitCredits ?? 0;
  const cost = price === undefined ? '' : ` This ${asset} costs ${price} and ${budget?.remainingCredits ?? 0} remain.`;
  return refuse(409, ART_BUDGET_EXHAUSTED, `Art budget: ${used} of ${limit} credits used.${cost} Only the user can raise it, after this turn ends.`);
}

/** Nothing was charged: the user has not approved this art, and only their click can. */
function approvalNeeded(approval: ArtBudgetApproval | null, runId: string | null, asset: string, price?: number): HostedRefusal {
  const ask = 'Do not dispatch it again: end your reply with an art card (<art-request credits="N">, see "Asking before spending") listing the art still to make, and the user approves it with a click.';
  let state = 'The user has not approved any art for this turn.';
  if (approval && approval.runId !== null && approval.runId !== runId) {
    state = 'The art the user approved last was paid for by an earlier turn.';
  } else if (approval) {
    const cost = price === undefined ? '' : ` This ${asset} costs ${price}.`;
    state = `The user approved ${approval.approvedCredits} credits on the last art card and ${approval.remainingCredits} are left.${cost}`;
  }
  return refuse(409, ART_APPROVAL_REQUIRED, `This project asks before spending credits. ${state} ${ask}`);
}

/** Nothing was charged: the turn that asked ended while the request was being priced. */
function runEnded(asset: string): HostedRefusal {
  return refuse(401, 'TOOL_TOKEN_INVALID', `This turn has ended, so this ${asset} was not made and nothing was charged.`);
}

/**
 * The cloud, not the agent, stopped this request: a wrong prompt or option is the
 * agent's to fix in the same turn, anything else may end the turn without the art.
 */
function failedInCloud(refusal: HostedRefusal): boolean {
  return refusal.status !== 400 && refusal.code !== 'GENERATION_PARAMS_INVALID';
}

function ratio(aspect: string): number {
  const [width, height] = aspect.split(':').map(Number);
  return width! / height!;
}

/** The service's own shape closest to the one asked for; the local resize sets the final file. */
function nearestAspect(wanted: string, offered: readonly OpenPixoGenerationAspect[]): OpenPixoGenerationAspect | undefined {
  if (!/^\d+:\d+$/u.test(wanted)) return undefined;
  const target = Math.log(ratio(wanted));
  return offered.reduce<OpenPixoGenerationAspect | undefined>((best, aspect) =>
    best === undefined || Math.abs(Math.log(ratio(aspect)) - target) < Math.abs(Math.log(ratio(best)) - target) ? aspect : best, undefined);
}

/** The voice and length count too, but only when set, so an image's open charge still matches after an update. */
function fingerprintOf(service: string, prompt: string, aspect: string | undefined, references: readonly HostedReferenceImage[], style?: string, duration?: number, variant?: number, resolution?: string): string {
  const hashes = references.map(reference => createHash('sha256').update(reference.bytes).digest('hex'));
  const audio = style === undefined && duration === undefined ? [] : [style ?? null, duration ?? null];
  // Like the audio fields, only when set, so a single request's open charge still matches.
  const variants = variant === undefined ? [] : [{ variant }];
  const size = resolution === undefined ? [] : [{ resolution }];
  return createHash('sha256').update(JSON.stringify([service, prompt, aspect ?? null, hashes, ...audio, ...variants, ...size])).digest('hex');
}

/** What the service's own catalogue entry allows for one audio request, checked before it is priced. */
function planHostedAudio(entry: OpenPixoGenerationService | undefined, service: string, prompt: string, body: AgentHostedRequestInput['body']):
  { ok: true; style?: string; duration?: number; warnings: string[] } | { ok: false; message: string } {
  const warnings: string[] = [];
  const kind = hostedAudioKind(service);
  // The cloud counts the trimmed prompt, by character.
  const length = [...prompt.trim()].length;
  if (entry && length > entry.maxPromptChars) return { ok: false, message: `This prompt is ${length} characters and ${service} takes at most ${entry.maxPromptChars}.` };
  if (entry?.minPromptChars !== undefined && length < entry.minPromptChars) return { ok: false, message: `This prompt is ${length} characters and ${service} needs at least ${entry.minPromptChars}.` };
  // A voice or a length the service can't take is left out with a warning: the cloud would refuse the
  // whole request, and the sound is still what the agent asked for. An unknown voice is a real mistake.
  const hasVoice = body.voice !== undefined && body.voice !== null && body.voice !== '';
  if (hasVoice && kind !== 'speech') warnings.push(`voice ignored: ${service} takes none`);
  if (typeof body.duration === 'number' && kind !== 'sfx') warnings.push(`duration ignored: ${service} cannot set its length`);
  const { style, duration: asked } = kind ? hostedAudioParams(kind, { voice: body.voice, duration: body.duration }) : { style: undefined, duration: undefined };
  if (hasVoice && kind === 'speech' && style === undefined) return { ok: false, message: 'voice must be a string.' };
  if (style !== undefined && entry && !entry.styles.includes(style)) return { ok: false, message: `${service} has no voice "${style}". Its voices: ${entry.styles.join(', ')}.` };
  let duration = asked;
  const limits = entry?.durationSeconds;
  if (duration !== undefined && limits) {
    duration = Math.min(limits.max, Math.max(limits.min, duration));
    if (duration !== asked) warnings.push(`duration ${asked} s rendered as ${duration} s, the nearest ${service} offers`);
  }
  return { ok: true, ...(style !== undefined ? { style } : {}), ...(duration !== undefined ? { duration } : {}), warnings };
}

/** Exactly what one hosted request sends, and so what it is priced on. */
export interface HostedRequestPlan {
  prompt: string;
  aspect?: OpenPixoGenerationAspect | undefined;
  /** Above `1k` only, and only for a service that offers it. */
  resolution?: OpenPixoGenerationResolution | undefined;
  style?: string | undefined;
  duration?: number | undefined;
  references: HostedReferenceImage[];
  warnings: string[];
}

export type HostedRequestPlanInput = Pick<AgentHostedRequestInput, 'service' | 'surface' | 'prompt' | 'pixelArt' | 'body' | 'projectDir' | 'workDir' | 'resolvedImageRefs'> & {
  hosted: Pick<OpenPixoHostedMedia, 'services'>;
};

/**
 * Shapes one hosted image, audio, 3D or walk-video request the way the cloud will be sent it:
 * the image's size and cutout wording, the nearest aspect the service offers, the
 * voice and length the service takes. It spends and reserves nothing, so the user's
 * own quote and the art budget price the very same request.
 */
export async function planHostedRequest(input: HostedRequestPlanInput):
  Promise<{ ok: true; plan: HostedRequestPlan } | HostedRefusal> {
  const { hosted, service, body } = input;
  const audio = input.surface === 'audio';
  const model3d = input.surface === 'model3d';
  const video = input.surface === 'video';
  const cutout = isOpenPixoRemoveBgService(service);
  if (!model3d && !cutout && (typeof input.prompt !== 'string' || !input.prompt.trim())) return refuse(400, 'GENERATION_PARAMS_INVALID', 'A prompt is required.');
  let references: HostedReferenceImage[] = [];
  let aspect: string | undefined;
  let resolution: OpenPixoGenerationResolution | undefined;
  let style: string | undefined;
  let duration: number | undefined;
  const warnings: string[] = [];
  let prompt: string;
  try {
    if (audio) {
      // Sent as given: audio has no shape, no cutout, no references and no art style.
      if (body.image || (Array.isArray(body.images) && body.images.length)) return refuse(400, 'GENERATION_PARAMS_INVALID', 'Audio takes no reference images.');
      prompt = input.prompt as string;
      const entry = (await hosted.services()).services.find(candidate => candidate.id === service);
      const plan = planHostedAudio(entry, service, prompt, body);
      if (!plan.ok) return refuse(400, 'GENERATION_PARAMS_INVALID', plan.message);
      style = plan.style;
      duration = plan.duration;
      warnings.push(...plan.warnings);
    } else if (cutout) {
      // Background removal reads only its one picture: a fixed prompt, no shape, no size, no style.
      if (input.surface !== 'image') return refuse(400, 'GENERATION_PARAMS_INVALID', `${service} makes images.`);
      const refs = input.resolvedImageRefs ?? await resolveProjectImageRefs(body.image, body.images, input.projectDir, input.workDir);
      if (refs.length !== 1) return refuse(400, 'GENERATION_PARAMS_INVALID', 'Background removal takes exactly one picture.');
      references = refs.map(ref => ({ bytes: Buffer.from(ref.dataUrl.slice(ref.dataUrl.indexOf(',') + 1), 'base64'), mime: ref.mime }));
      prompt = OPENPIXO_REMOVE_BG_PROMPT;
    } else if (video) {
      // A walk clip animates one picture with the prompt as written; its length, size and loop
      // belong to the service, so nothing else is sent or priced.
      const refs = input.resolvedImageRefs ?? await resolveProjectImageRefs(body.image, body.images, input.projectDir, input.workDir);
      if (refs.length !== 1) return refuse(400, 'GENERATION_PARAMS_INVALID', 'A walk animation takes exactly one picture to animate.');
      references = refs.map(ref => ({ bytes: Buffer.from(ref.dataUrl.slice(ref.dataUrl.indexOf(',') + 1), 'base64'), mime: ref.mime }));
      prompt = input.prompt as string;
      const entry = (await hosted.services()).services.find(candidate => candidate.id === service);
      const length = [...prompt.trim()].length;
      if (entry && length > entry.maxPromptChars) return refuse(400, 'GENERATION_PARAMS_INVALID', `This prompt is ${length} characters and ${service} takes at most ${entry.maxPromptChars}.`);
    } else {
      // The same validation the quote route uses, so a reference stays inside the project.
      const refs = input.resolvedImageRefs ?? await resolveProjectImageRefs(body.image, body.images, input.projectDir, input.workDir);
      references = refs.map(ref => ({ bytes: Buffer.from(ref.dataUrl.slice(ref.dataUrl.indexOf(',') + 1), 'base64'), mime: ref.mime }));
      const plan = model3d ? null : planImageOutput({ width: body.width, height: body.height, aspect: body.aspect, background: body.background, pixelArt: input.pixelArt, prompt: input.prompt as string });
      // Size, cutout and shape belong to images; a 3D model is priced from its reference alone.
      prompt = plan ? promptForImagePlan(input.prompt as string, plan) : OPENPIXO_MODEL3D_PROMPT;
      aspect = !plan ? undefined : plan.size?.aspect ?? (typeof body.aspect === 'string' && body.aspect ? body.aspect : undefined);
      if (aspect) {
        const offered = (await hosted.services()).services.find(entry => entry.id === service)?.aspects;
        if (offered && !offered.includes(aspect as OpenPixoGenerationAspect)) {
          const nearest = nearestAspect(aspect, offered);
          if (nearest) { warnings.push(`aspect ${aspect} rendered as ${nearest}, the nearest this service offers`); aspect = nearest; }
        }
      }
      // 1K is the base size and goes unsaid; a larger one is sent only where the service sells it.
      const asked = plan ? parseOpenPixoResolution(body.resolution) : undefined;
      if (asked && asked !== '1k') {
        const offered = (await hosted.services()).services.find(entry => entry.id === service)?.resolutions ?? [];
        if (offered.includes(asked)) resolution = asked;
        else warnings.push(`resolution ${asked} is not offered by this service; rendered at 1k`);
      }
    }
  } catch (error) {
    return fromCloud(error);
  }
  return { ok: true, plan: { prompt, aspect: aspect as OpenPixoGenerationAspect | undefined, ...(resolution ? { resolution } : {}), ...(style !== undefined ? { style } : {}),
    ...(duration !== undefined ? { duration } : {}), references, warnings } };
}

/**
 * Decides whether an agent's hosted image, audio or 3D model may be made and on what terms. The daemon
 * gets its own price and mints its own request id; everything about money comes from
 * here, and what the cloud is sent afterwards is exactly what was priced.
 *
 * Whatever a retry looks like, it cannot charge twice: an identical request whose
 * charge is still open reuses that charge's request id and quote, and the cloud
 * answers those with the job it already has.
 */
export async function prepareAgentHostedRequest(input: AgentHostedRequestInput): Promise<AgentHostedDecision> {
  const { ledger, hosted, grant, projectId, service } = input;
  if (grant.projectId !== projectId) return refuse(403, 'FORBIDDEN', 'A tool token can only use its own project\'s art budget.');
  const confirm = new AccountError('GENERATION_CONFIRMATION_REQUIRED');
  const audio = input.surface === 'audio';
  const model3d = input.surface === 'model3d';
  const video = input.surface === 'video';
  const asset = audio ? 'audio' : model3d ? '3D model' : video ? 'animation' : 'image';
  // While planning, a budget the user set pays only for style samples; other assets wait.
  if (gamePlanIsPending(input.metadata) && (audio || model3d || video)) {
    return refuse(confirm.status, confirm.code, `This ${asset} would spend credits, which waits until the user approves the plan.`);
  }
  const budget = ledger.read(projectId);
  if (!budget || budget.limitCredits === 0) {
    return refuse(confirm.status, confirm.code, `This ${asset} would spend credits, and this project has no art budget. Only the user can set one.`);
  }
  const runId = grant.runId ?? null;
  // Leaves no charge behind, so the run's approval is told: if this ends the turn,
  // the art it was approved for carries over to the next one (`approvalCarriesOver`).
  const refusedByCloud = (refusal: HostedRefusal): HostedRefusal => {
    if (runId !== null && failedInCloud(refusal)) ledger.noteArtFailure(projectId, runId);
    return refusal;
  };
  const planned = await planHostedRequest(input);
  if (!planned.ok) return refusedByCloud(planned);
  const { prompt, aspect, resolution, style, duration, references, warnings } = planned.plan;

  const fingerprint = fingerprintOf(service, prompt, aspect, references, style, duration, input.variant, resolution);
  // In ask mode only an approved art card pays. Planning's style samples are the
  // exception: the user approved the budget for them directly.
  const requireApproval = ledger.readMode(projectId) === 'ask' && !gamePlanIsPending(input.metadata);
  const request = (charge: { quoteId: string; requestId: string }): AgentHostedDecision => ({ ok: true, hosted: {
    quoteId: charge.quoteId, cloudRequestId: charge.requestId, prompt, aspect: aspect as OpenPixoGenerationAspect | undefined, ...(resolution ? { resolution } : {}),
    ...(style !== undefined ? { style } : {}), ...(duration !== undefined ? { duration } : {}), warnings,
  } });

  // Pricing awaited; the run may have ended meanwhile (see `ArtBudgetLedger.runMaySpend`).
  if (!ledger.runMaySpend(runId)) return runEnded(asset);
  const open = ledger.takeReusable(projectId, fingerprint, runId);
  if (open) return request(open);
  if (budget.remainingCredits <= 0) return exhausted(budget, asset);
  if (requireApproval) {
    // Checked again with the price, inside the reservation; this spares a quote that cannot be paid.
    const approval = ledger.readApproval(projectId);
    if (!approvalUsableBy(approval, runId)) return approvalNeeded(approval, runId, asset);
  }

  let quote;
  try {
    quote = await hosted.quote(service, { prompt, ...(aspect ? { aspect: aspect as OpenPixoGenerationAspect } : {}), ...(resolution ? { resolution } : {}),
      ...(style !== undefined ? { style } : {}), ...(duration !== undefined ? { duration } : {}) }, references);
  } catch (error) {
    return refusedByCloud(fromCloud(error));
  }
  // No await between the budget check and the charge: see `ArtBudgetLedger.reserve`.
  const reserved = ledger.reserve({ projectId, runId, fingerprint, quoteId: quote.quoteId, service, credits: quote.credits,
    requestId: `artbudget-${randomUUID()}`, requireApproval });
  if (!reserved.ok) {
    if (reserved.reason === 'run-ended') return runEnded(asset);
    return reserved.reason === 'approval' ? approvalNeeded(reserved.approval, runId, asset, quote.credits) : exhausted(reserved.budget, asset, quote.credits);
  }
  const decision = request(reserved.charge);
  if (!reserved.reused && decision.ok) {
    if (quote.credits > quote.available) {
      ledger.releaseIfNeverSubmitted(reserved.charge.requestId);
      return refusedByCloud(fromCloud(new AccountError('INSUFFICIENT_CREDITS')));
    }
    decision.newCharge = { credits: quote.credits, available: quote.available };
  }
  return decision;
}
