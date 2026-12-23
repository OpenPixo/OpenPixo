import { PRODUCT_CLI_NAME, type GameVerifyContext, type PublishedGamesResponse, type PublishJob, type PublishRequest, type PublishStartResponse, type PublishStatusResponse } from '@openpixo/contracts';
import { parseArgs } from 'node:util';
import { resolveDaemonUrl } from '../daemon-url.js';
import { gameToolResolver } from '../game/verify.js';
import { runProjectBuild } from './build.js';
import { FILE_REVIEW_USAGE, readPublicSelection } from './file-selection-cli.js';
import { agreedPriceOption } from '../account/cli-common.js';
import { extraGamePrice } from './extra-game.js';
import { isWebProject } from './web-project.js';

const USAGE = `${PRODUCT_CLI_NAME} publish [--project <id>] [--title <text>] [--accept-terms] [--pay-extra-game] [--no-build] [--json]
    Put this web game on a public link, or update the link it already has. Waits and prints the link.
    ${FILE_REVIEW_USAGE}
    --accept-terms is your agreement to the sharing rules, needed once per account.
    --pay-extra-game agrees to the one-time credit charge for a game beyond your plan's game count.
      Updates to that game stay free. Only the creator can give it, never an agent.
      With --price <credits> it agrees to that price only: at another one nothing is published or charged.
${PRODUCT_CLI_NAME} publish status [--project <id>] [--json]
${PRODUCT_CLI_NAME} publish remove [--project <id> | --share <share id>] [--json]
    --share removes any link on your account by its id, also one whose project is gone.
${PRODUCT_CLI_NAME} publish list [--json]
    Every public link on your account, with plays, online features and room usage. Only the creator
    can run it, as on the 游戏管理 page.`;

export interface PublishCliOptions {
  /** Test seam for the wait between status polls. */
  pollMs?: number;
}

export class CliApiError extends Error {
  constructor(message: string, readonly payload?: unknown) { super(message); }
}

/** Calls a project route on the local daemon. Shared with `pixo rooms`. */
export async function projectApi(flagUrl: string | undefined, projectId: string) {
  return daemonApi(flagUrl, `/api/projects/${encodeURIComponent(projectId)}`);
}

/** Calls an account route of the game hub, `/api/published-games...`. Shared with `pixo rooms limit --share`. */
export async function publishedGamesApi(flagUrl: string | undefined) {
  return daemonApi(flagUrl, '/api/published-games');
}

async function daemonApi(flagUrl: string | undefined, prefix: string) {
  const base = (await resolveDaemonUrl({ flagUrl: flagUrl ?? null })).replace(/\/$/u, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
  if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
  return async <T>(suffix: string, method = 'GET', body?: unknown): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(`${base}${prefix}${suffix}`, { method, headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new CliApiError('OpenPixo could not be reached. Open the app and try again.'); }
    const data = await response.json().catch(() => null) as (T & { error?: { message?: string } }) | null;
    if (!response.ok) throw new CliApiError(data?.error?.message ?? 'Something went wrong. Try again.', data);
    return data as T;
  };
}

export function printCliFailure(error: unknown, json: boolean): void {
  const message = error instanceof Error ? error.message : String(error);
  if (json) console.log(JSON.stringify(error instanceof CliApiError && error.payload ? error.payload : { error: { message } }));
  else console.error(message);
  process.exitCode = 1;
}

const PHASE_TEXT: Record<PublishJob['phase'], string> = {
  building: 'Building the game...', checking: 'Checking the build...', uploading: 'Uploading...', activating: 'Putting the new version live...', done: '', failed: '',
};

/** The one-time price the daemon puts beside PUBLISH_EXTRA_GAME_REQUIRED. */
function extraGameCredits(job: PublishJob): number | null {
  const credits = (job.error as { credits?: unknown } | undefined)?.credits;
  return typeof credits === 'number' && Number.isSafeInteger(credits) && credits > 0 ? credits : null;
}

function printExtraGameHint(job: PublishJob): void {
  const credits = extraGameCredits(job);
  const price = credits === null ? 'the one-time credit charge' : `${credits} credits, charged once`;
  console.error(process.env.PIXO_TOOL_TOKEN
    ? `This spends the creator's credits. Ask the creator to confirm it in the Share dialog, or to run ${PRODUCT_CLI_NAME} publish --pay-extra-game themselves.`
    : `To publish it for ${price}, run ${PRODUCT_CLI_NAME} publish --pay-extra-game${credits === null ? '' : ` --price ${credits}`}. Or see the plans: ${PRODUCT_CLI_NAME} credits catalog`);
}

function printFailedJob(job: PublishJob): void {
  console.error(job.error?.message ?? 'Publishing failed.');
  if (job.error?.code === 'PUBLISH_EXTRA_GAME_REQUIRED') printExtraGameHint(job);
  if (job.error?.code === 'INSUFFICIENT_CREDITS') console.error(`See your balance with ${PRODUCT_CLI_NAME} credits balance, and buy credits with ${PRODUCT_CLI_NAME} credits catalog and ${PRODUCT_CLI_NAME} credits buy <sku>. Then publish again.`);
  if (job.refusedFiles?.length) console.error(['Refused files:', ...job.refusedFiles.map(file => `  ${file}`)].join('\n'));
  if (job.error?.code === 'SHARE_TERMS_REQUIRED') console.error(`Read the sharing rules, then run ${PRODUCT_CLI_NAME} publish --accept-terms yourself, or tick the box in the Share dialog.`);
}

function printStatus(status: PublishStatusResponse): void {
  if (status.game) {
    console.log(`Link: ${status.game.url}`);
    console.log(`Title: ${status.game.title}\nVersion: ${status.game.version}\nState: ${status.game.state.replace('_', ' ')}\nPlays this month: ${status.game.playsThisMonth}`);
    if (status.game.removedReason) console.log(`Removed because: ${status.game.removedReason}`);
    if (status.game.extraPaid) console.log('Extra game: paid once, not counted against your plan.');
  } else console.log('Not published.');
  const reasons = { no_cloud: 'This build has no OpenPixo cloud.', signed_out: `Sign in first: ${PRODUCT_CLI_NAME} account login`,
    paused: 'Public links are not open yet.', engine_unsupported: 'Only web games can be published.' };
  if (status.unavailableReason) console.log(reasons[status.unavailableReason]);
  if (status.publishPlan?.planRequired) console.log(`Publishing a link needs a subscription. See the plans: ${PRODUCT_CLI_NAME} credits catalog`);
  else if (status.publishPlan) {
    const megabytes = Math.floor(status.publishPlan.maxGameBytes / 1_048_576);
    console.log(`Live games: ${status.publishPlan.liveGames} of ${status.publishPlan.maxLiveGames}\nMost per game: ${megabytes} MB`);
    if (status.publishPlan.extraGames) console.log(`Extra games (paid once, not counted): ${status.publishPlan.extraGames}`);
    const price = extraGamePrice(status.publishPlan, status.game);
    if (price !== null) console.log(`All of your plan's games are in use. Publish this one for ${price} credits, charged once: ${PRODUCT_CLI_NAME} publish --pay-extra-game --price ${price}`);
  }
  if (!status.termsAccepted && status.termsUrl) console.log(`Sharing rules: ${status.termsUrl}`);
}

const STATE_TEXT: Record<PublishedGamesResponse['games'][number]['game']['state'], string> = { live: 'live', under_review: 'under review', removed: 'removed by OpenPixo' };

function printList(list: PublishedGamesResponse): void {
  if (!list.available) {
    console.log(list.unavailableReason === 'signed_out' ? `Sign in first: ${PRODUCT_CLI_NAME} account login` : 'This build has no OpenPixo cloud.');
    return;
  }
  const plan = list.account?.publishPlan;
  if (plan?.planRequired) console.log(`No subscription: existing links keep working, new ones need a plan. See ${PRODUCT_CLI_NAME} credits catalog`);
  else if (plan) console.log(`Live games: ${plan.liveGames} of ${plan.maxLiveGames}${plan.extraGames ? `, plus ${plan.extraGames} extra` : ''}`);
  const online = list.account?.onlineAccount;
  if (online) console.log(`Online features this month: ${online.requests} of ${online.maxRequests} requests, ${Math.ceil(online.bytes / 1_048_576)} of ${Math.floor(online.maxBytes / 1_048_576)} MB${online.state === 'ok' ? '' : ` (${online.state})`}`);
  if (!list.games.length) { console.log(`No public links yet. Publish a web game with ${PRODUCT_CLI_NAME} publish.`); return; }
  for (const { game, rooms, online: usage, project } of list.games) {
    console.log(`\n${game.title}  [${STATE_TEXT[game.state]}]  ${game.url}`);
    console.log(`  Share id: ${game.shareId}   Project: ${project ? `${project.name} (${project.id})` : 'none on this computer'}`);
    console.log(`  Version ${game.version}, updated ${game.updatedAt.slice(0, 10)}, ${game.playsThisMonth} plays this month`);
    if (game.removedReason) console.log(`  Removed because: ${game.removedReason}`);
    if (usage && usage.gameRequests + usage.players > 0) console.log(`  Online: ${usage.players} players, ${usage.gameRequests} requests this month`);
    if (rooms.playerMinutes || rooms.openRooms) console.log(`  Rooms: ${rooms.openRooms} open, ${rooms.playerMinutes} player-minutes, ${rooms.creditsCharged} of ${rooms.monthlyCreditLimit} credits`);
  }
}

/** Builds in this process for an agent: its token may not make the daemon run project commands. */
async function buildInsideAgentSandbox(api: Awaited<ReturnType<typeof projectApi>>): Promise<void> {
  const prepared = await api<GameVerifyContext>('/game/verify/context');
  if (!isWebProject(prepared.profile, prepared.projectDir)) return; // The publish request answers with the plain refusal.
  await runProjectBuild({ profile: prepared.profile, projectDir: prepared.projectDir, resolveTool: gameToolResolver({ ...prepared.toolPaths }) });
}

export async function runPublishCli(args: string[], options: PublishCliOptions = {}): Promise<void> {
  let json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(USAGE); return; }
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      json: { type: 'boolean' }, project: { type: 'string' }, share: { type: 'string' }, title: { type: 'string' }, 'accept-terms': { type: 'boolean' },
      'review-files': { type: 'boolean' }, 'public-files': { type: 'string' },
      'pay-extra-game': { type: 'boolean' }, price: { type: 'string' }, 'no-build': { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    const command = positionals[0] ?? 'publish';
    if (positionals.length > 1 || !['publish', 'status', 'remove', 'list'].includes(command)) throw new Error(`Usage: ${USAGE}`);
    if (command === 'list' || (command === 'remove' && values.share !== undefined)) {
      if (command === 'remove' && values.project !== undefined) throw new Error(`Pass --project or --share, not both.\n${USAGE}`);
      const account = await publishedGamesApi(values['daemon-url']);
      if (command === 'list') {
        const list = await account<PublishedGamesResponse>('');
        if (json) console.log(JSON.stringify(list, null, 2)); else printList(list);
        return;
      }
      const result = await account<{ ok: true }>(`/${encodeURIComponent(values.share!)}`, 'DELETE');
      if (json) console.log(JSON.stringify(result)); else console.log('Removed the public link. It stops working within a minute.');
      return;
    }
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required: pass --project <id>.\n${USAGE}`);
    const api = await projectApi(values['daemon-url'], projectId);

    if (command === 'status') {
      const status = await api<PublishStatusResponse>('/publish');
      if (json) console.log(JSON.stringify(status, null, 2)); else printStatus(status);
      return;
    }
    if (command === 'remove') {
      const result = await api<{ ok: true }>('/publish', 'DELETE');
      if (json) console.log(JSON.stringify(result)); else console.log('Removed the public link. It stops working within a minute.');
      return;
    }

    if (values['review-files']) {
      console.log(JSON.stringify(await api('/game/export?review=1'), null, 2));
      return;
    }
    const price = agreedPriceOption(values.price);
    if (price !== undefined && !values['pay-extra-game']) throw new Error('--price goes with --pay-extra-game.');
    const request: PublishRequest = { ...(values.title !== undefined ? { title: values.title } : {}),
      ...(values['public-files'] !== undefined ? { publicFiles: await readPublicSelection(values['public-files']) } : {}),
      ...(values['accept-terms'] ? { acceptTerms: true } : {}), ...(values['pay-extra-game'] ? { payExtraGame: true } : {}),
      // An agent may not pay, and names no price.
      ...(price !== undefined && !process.env.PIXO_TOOL_TOKEN ? { expectedCredits: price } : {}),
      ...(values['no-build'] ? { skipBuild: true } : {}) };
    if (process.env.PIXO_TOOL_TOKEN && !request.skipBuild) {
      if (!json) console.error(PHASE_TEXT.building);
      await buildInsideAgentSandbox(api);
      request.skipBuild = true;
    }
    const { job: started } = await api<PublishStartResponse>('/publish', 'POST', request);
    let phase: PublishJob['phase'] | null = null;
    let done = 0;
    let job = started;
    for (;;) {
      if (!json && job.phase !== phase && PHASE_TEXT[job.phase]) console.error(PHASE_TEXT[job.phase]);
      if (!json && job.phase === 'uploading' && job.filesDone !== done && job.filesTotal) console.error(`  ${job.filesDone} of ${job.filesTotal} files`);
      phase = job.phase; done = job.filesDone;
      if (job.phase === 'done' || job.phase === 'failed') break;
      await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 1000));
      const status = await api<PublishStatusResponse>('/publish');
      if (!status.job || status.job.id !== started.id) throw new Error('The publish stopped because OpenPixo restarted. Your link still shows the previous version. Publish again.');
      job = status.job;
    }
    if (job.phase === 'failed') {
      if (json) console.log(JSON.stringify({ job, error: job.error, ...(job.refusedFiles ? { refusedFiles: job.refusedFiles } : {}) }, null, 2));
      else printFailedJob(job);
      process.exitCode = 1;
      return;
    }
    const final = await api<PublishStatusResponse>('/publish');
    if (json) console.log(JSON.stringify(final, null, 2));
    else console.log(final.game ? `Published: ${final.game.url}` : 'Published. Run pixo publish status for the link.');
  } catch (error) {
    printCliFailure(error, json);
  }
}
