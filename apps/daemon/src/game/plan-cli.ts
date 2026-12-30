import { parseArgs } from 'node:util';
import {
  ART_SPENDING_MODE_DEFAULT,
  ART_SPENDING_MODES,
  GAME_PLAN_FILE,
  PRODUCT_CLI_NAME,
  gamePlanFileNotes,
  gameScreenText,
  parseArtApprovalCredits,
  parseArtBudgetCredits,
  parseArtSpendingMode,
  type ApproveArtRequest,
  type ApproveGamePlanResponse,
  type ArtBudgetResponse,
  type DecideGamePlanChangeRequest,
  type EditGamePlanRequest,
  type EditGamePlanResponse,
  type GamePlanDifference,
  type GamePlanFileProblem,
  type GamePlanFileState,
  type GamePlanView,
  type GamePlanViewResponse,
  type MarkGameStageRequest,
  type ResolveGamePlanFileRequest,
  type ArtSpendingMode,
  type SetArtBudgetRequest,
  type GamePlanProposalProblem,
  type GamePlanResponse,
  type GameScaffoldResponse,
  type StartNextStageConversationRequest,
  type StartNextStageConversationResponse,
} from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { recipeCliText } from '../recipes/cli-common.js';

export const GAME_PLAN_USAGE = `${PRODUCT_CLI_NAME} game plan [approve --revision <sha256>] [--project <id>] [--json]
  Review the proposal and its revision. Only the user can approve that exact revision. Once approved: its stages, how far each has come, and every change with the message that asked for it.
${PRODUCT_CLI_NAME} game plan change approve|take-back <changeId> [--project <id>] [--json]
  Say yes to a change that waits, or take back one that is not built yet. Only the user can, while the project is idle.
${PRODUCT_CLI_NAME} game plan stage finish|reopen <stageId> [--project <id>] [--json]
  Mark a stage finished, or open a finished one again. Only the user can, while the project is idle.
${PRODUCT_CLI_NAME} game plan check [--project <id>] [--json]
  Show how OpenPixo reads ${GAME_PLAN_FILE} right now: edits it has not taken in yet, and what makes the file unreadable.
${PRODUCT_CLI_NAME} game plan file accept|restore [--project <id>] [--json]
  Show an edit made to ${GAME_PLAN_FILE} outside a turn and take it in, or write OpenPixo's copy back. Only the user can, while the project is idle.
${PRODUCT_CLI_NAME} game plan edit --find <text> --replace <text> [--project <id>] [--json]
  Replace one passage of ${GAME_PLAN_FILE}. <text> to find occurs once in the file; --prompt-file <path|-> reads the replacement instead. A new or dropped stage, or more pictures, still waits for the user's yes.
${PRODUCT_CLI_NAME} game plan budget [--credits <n>] [--mode ask|auto] [--project <id>] [--json]
  Show or set the art budget. Zero disables spending. During planning, images use the budget without art cards. During the build, ask requires approval for each batch and auto spends within the budget. Only the user can change it while the project is idle.
${PRODUCT_CLI_NAME} game plan next-stage --from <conversationId> [--look] [--locale <locale>] [--project <id>] [--json]
  Open a new conversation for the next build stage and print the message to send there first. The current stage has to be ready to try or marked finished. A plan without numbered stages goes by the last stage label and completion line in <conversationId>. The plan and project notes reach the new conversation on their own. With --look the conversation is for the stage that was just built instead: a fresh agent lays its screens beside their pictures and repairs what got lost, once for each stage. An agent cannot do this.
${PRODUCT_CLI_NAME} game plan approve-art --credits <n> [--project <id>] [--json]
  Approve the agent's art card as the user: its next turn may spend up to <n> credits, within the budget. An agent cannot approve.
${PRODUCT_CLI_NAME} game scaffold --template <id> [--project <id>] [--json]
  Copy a starter (${PRODUCT_CLI_NAME} project game-templates) into this project's empty folder. Waits for an approved plan.`;

function creditsFlag(flag: string, value: string): number {
  const credits = /^\d+$/u.test(value) ? parseArtBudgetCredits(Number(value)) : null;
  if (credits === null) throw Object.assign(new Error(`${flag} must be a whole number of credits.`), { code: 'BAD_REQUEST' });
  return credits;
}

function modeFlag(value: string): ArtSpendingMode {
  const mode = parseArtSpendingMode(value);
  if (mode === null) throw Object.assign(new Error(`--mode must be one of ${ART_SPENDING_MODES.join(', ')}.`), { code: 'BAD_REQUEST' });
  return mode;
}

/** The budget, how it is spent, and the approval waiting for a turn, in plain lines. */
function artBudgetLines(body: ArtBudgetResponse): string {
  const lines = [body.budget ? `Art budget: ${body.budget.usedCredits} of ${body.budget.limitCredits} credits used.` : 'This project has no art budget.'];
  const mode = body.mode ?? ART_SPENDING_MODE_DEFAULT;
  lines.push('During planning, images use the budget without art cards.');
  lines.push(mode === 'ask' ? 'During the build, each batch needs approval on an art card.' : 'During the build, images use the budget without art cards.');
  const approval = body.approval;
  if (approval) {
    lines.push(approval.runId !== null
      ? `Approved: ${approval.approvedCredits} credits, ${approval.usedCredits} used by a turn, ${approval.remainingCredits} left for that turn.`
      : approval.carriedOver
        ? `Approved: ${approval.approvedCredits} credits; an earlier turn stopped after using ${approval.usedCredits}, and ${approval.remainingCredits} carry over to the next turn.`
        : `Approved: ${approval.approvedCredits} credits, waiting for the next turn.`);
  }
  return lines.join('\n');
}

/** Keep terminal controls in a proposal from erasing or replacing the text under review. */
function reviewText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,
    value => '\\u' + value.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** Why the latest reply cannot be approved, in words the user can pass on to the agent. */
export function proposalProblemText(problem: GamePlanProposalProblem): string {
  switch (problem.code) {
    case 'too-long': return `The reply is ${problem.length} characters; a plan can have at most ${problem.max}.`;
    case 'ending': return 'The last line is not "Ready for approval." (等待批准。) on its own.';
    case 'stages': return `It lists ${problem.found} stage lines ("Stage 1: …" or "阶段 1：…"); a plan needs 1 to ${problem.max}.`;
    case 'stage-line': return `"${reviewText(problem.line)}" is not written as "Stage 2: …" (阶段 2：…), so it would be left out.`;
    case 'stage-numbers': return 'The stage lines are not numbered 1, 2, 3… in order, or name a different total.';
    case 'visual-target': return problem.reason === 'several'
      ? 'It has more than one "Gameplay target:" (画面目标：) line; keep only the chosen image.'
      : `The "Gameplay target:" (画面目标：) line names ${reviewText(problem.target ?? '')}, which is not the path of a PNG, JPEG or WebP image inside the project.`;
  }
}

const FILE_PROBLEMS: Record<GamePlanFileProblem, string> = {
  'no-stages': 'it has no stage headings', 'too-many-stages': 'it has too many stages', 'too-long': 'it is too long', 'merge-conflict': 'it holds merge conflict marks',
};
const DIFFERENCES: Record<GamePlanDifference['kind'], (title: string) => string> = {
  add: title => `adds stage "${title}"`, drop: title => `drops stage "${title}"`, edit: title => `changes stage "${title}"`,
  about: () => 'changes the text before the stages', rest: () => 'changes the text after the stages', order: () => 'changes the order of the stages',
};

/** How the app reads the plan file. */
function fileLines({ status, problem, changes }: GamePlanFileState): string {
  if (status === 'missing') return `${GAME_PLAN_FILE} is not in the game's folder. The next turn writes it again.`;
  if (status === 'unreadable') return `${GAME_PLAN_FILE} cannot be read as a plan: ${problem ? FILE_PROBLEMS[problem] : 'it is a folder or a link, not a file'}.`;
  if (status === 'same') return `${GAME_PLAN_FILE} says what OpenPixo has.`;
  return [`${GAME_PLAN_FILE} was edited and OpenPixo has not taken this in yet. The edit:`, ...changes.map(change => `- ${DIFFERENCES[change.kind](reviewText(change.title))}`)].join('\n');
}

function viewLines(view: GamePlanView): string[] {
  const notes = gamePlanFileNotes(view);
  return [
    ...view.stages.flatMap(stage => [`${stage.number ?? '-'}. ${stage.title} [${stage.id}] ${notes.stages[stage.id]?.join('. ') ?? ''}`,
      ...stage.screens.map(screen => `   Screen: ${screen.name} = ${screen.target} (${gameScreenText(screen, 'en')})${screen.lacks ? `. ${screen.lacksOld ? 'Missing before the game last changed' : 'Still missing'}: ${screen.lacks}` : ''}`)].map(reviewText)),
    ...(view.changes.length ? ['Changes, newest first:', ...view.changes.map((change, i) => reviewText(`- [${change.id}] ${notes.changes[i]}`))] : []),
    ...(view.file.status === 'same' ? [] : [fileLines(view.file)]),
  ];
}

function planLines({ plan, view, proposal, proposalProblems }: GamePlanResponse): string {
  if (!plan) return 'This project needs no plan.';
  const lines = [`Plan: ${plan.status}`, ...(view ? viewLines(view) : [])];
  if (proposal) {
    lines.push(`Proposal: ${reviewText(proposal.messageId)}`, reviewText(proposal.content));
    if (proposal.visualTarget) lines.push(`Visual target: ${reviewText(proposal.visualTarget)}`);
    lines.push(`Revision: ${reviewText(proposal.revision)}`);
  } else if (proposalProblems?.length) {
    lines.push('The latest reply reads as a plan but cannot be approved. Ask the agent to fix it:', ...proposalProblems.map(problem => `- ${proposalProblemText(problem)}`));
  } else if (plan.status === 'planning') {
    lines.push('No plan to approve right now. A plan can be approved while it is complete and the latest reply of its chat, and no turn is running.');
  }
  return lines.join('\n');
}

async function call<T>(base: string, route: string, init: RequestInit): Promise<T> {
  const response = await fetch(`${base}${route}`, init);
  const body = await response.json() as T & { error?: { message?: string; code?: string } };
  if (!response.ok) {
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), { code: body.error?.code });
  }
  return body;
}

/** `pixo game plan` and `pixo game scaffold`, over the same endpoints the web UI uses. */
export async function runGamePlanCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    const command = args[0];
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      project: { type: 'string' }, template: { type: 'string' }, json: { type: 'boolean' },
      'art-budget': { type: 'string' }, credits: { type: 'string' }, mode: { type: 'string' },
      help: { type: 'boolean', short: 'h' }, 'daemon-url': { type: 'string' },
      from: { type: 'string' }, look: { type: 'boolean' }, locale: { type: 'string' }, revision: { type: 'string' },
      find: { type: 'string' }, replace: { type: 'string' }, 'prompt-file': { type: 'string' },
    } });
    json = values.json === true;
    if (values.help) { console.log(GAME_PLAN_USAGE); return; }
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required.\n${GAME_PLAN_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/, '');
    const project = `/api/projects/${encodeURIComponent(projectId)}`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    const agentToken = process.env.PIXO_TOOL_TOKEN;
    if (agentToken) headers.authorization = `Bearer ${agentToken}`;

    let result: GamePlanResponse | ApproveGamePlanResponse | GameScaffoldResponse | ArtBudgetResponse | StartNextStageConversationResponse
      | GamePlanViewResponse | GamePlanFileState | EditGamePlanResponse;
    let line: string;
    const post = <T,>(route: string, body: unknown) => call<T>(base, `${project}/game-plan/${route}`, { method: 'POST', headers, body: JSON.stringify(body) });
    /** The daemon refuses an agent's token for these too; failing here says why without a round trip. */
    const onlyTheUser = () => {
      if (agentToken) throw Object.assign(new Error('Only the user can decide about the plan. Ask them to do it on the Plan page.'), { code: 'FORBIDDEN' });
    };
    const userStep = async (route: string, body: DecideGamePlanChangeRequest | MarkGameStageRequest | ResolveGamePlanFileRequest) => {
      onlyTheUser();
      return post<GamePlanViewResponse>(route, body);
    };
    /** Reading is open to everyone on this machine, and the route takes no agent's token. */
    const readPlan = () => {
      const { authorization: _agent, ...local } = headers;
      return call<GamePlanResponse>(base, `${project}/game-plan`, { headers: local });
    };
    const planFileState = async () => {
      const { view } = await readPlan();
      if (!view) throw Object.assign(new Error('This project has no approved plan with stages.'), { code: 'NOT_FOUND' });
      return view.file;
    };
    const [topic, verb, target] = positionals;
    if (command === 'scaffold') {
      if (!values.template) throw new Error(`--template required.\n${GAME_PLAN_USAGE}`);
      const body = await call<GameScaffoldResponse>(base, `${project}/game/scaffold`, { method: 'POST', headers, body: JSON.stringify({ templateId: values.template }) });
      result = body;
      line = `Scaffolded ${body.templateId} (${body.engine}) into ${body.projectDir}`;
    } else if (positionals[0] === 'approve') {
      // The daemon refuses this token too; failing here says why without a round trip.
      if (agentToken) throw Object.assign(new Error('Only the user can approve the plan. Ask them to press the approve button.'), { code: 'FORBIDDEN' });
      if (values['art-budget'] !== undefined) {
        throw Object.assign(new Error(`Set the art budget separately with ${PRODUCT_CLI_NAME} game plan budget --credits <n>.`), { code: 'BAD_REQUEST' });
      }
      const revision = values.revision?.toLowerCase();
      if (!revision || !/^[0-9a-f]{64}$/u.test(revision)) {
        throw Object.assign(new Error(`Review the proposal with ${PRODUCT_CLI_NAME} game plan, then pass --revision <sha256>.`), { code: 'BAD_REQUEST' });
      }
      const { plan, proposal } = await call<GamePlanResponse>(base, `${project}/game-plan`, { headers });
      if (plan?.status !== 'planning' || proposal?.revision !== revision) {
        throw Object.assign(new Error(`The reviewed proposal is no longer available. Check ${PRODUCT_CLI_NAME} game plan again.`), { code: 'CONFLICT' });
      }
      result = await call<ApproveGamePlanResponse>(base, `${project}/game-plan/approve`, {
        method: 'POST', headers, body: JSON.stringify({ proposal: { messageId: proposal.messageId, content: proposal.content } }),
      });
      line = 'Plan approved.';
    } else if (positionals[0] === 'budget') {
      const change = values.credits !== undefined || values.mode !== undefined;
      if (change && agentToken) {
        // The daemon refuses this token too; failing here says why without a round trip.
        throw Object.assign(new Error('Only the user can set the art budget. Ask them to change it when this turn ends.'), { code: 'FORBIDDEN' });
      }
      const update: SetArtBudgetRequest = {
        ...(values.credits !== undefined ? { credits: creditsFlag('--credits', values.credits) } : {}),
        ...(values.mode !== undefined ? { mode: modeFlag(values.mode) } : {}),
      };
      const body = await call<ArtBudgetResponse>(base, `${project}/art-budget`, change ? { method: 'POST', headers, body: JSON.stringify(update) } : { headers });
      result = body;
      line = artBudgetLines(body);
    } else if (positionals[0] === 'next-stage') {
      if (agentToken) throw Object.assign(new Error('Only the user can start a new conversation for the next stage.'), { code: 'FORBIDDEN' });
      if (!values.from) throw new Error(`--from required.\n${GAME_PLAN_USAGE}`);
      const request: StartNextStageConversationRequest = { fromConversationId: values.from, ...(values.locale ? { locale: values.locale } : {}), ...(values.look ? { look: true } : {}) };
      const body = await call<StartNextStageConversationResponse>(base, `${project}/game-plan/next-stage-conversation`, { method: 'POST', headers, body: JSON.stringify(request) });
      result = body;
      line = `Conversation ${body.conversation.id} for stage ${body.stage}${body.total ? ` of ${body.total}` : ''}. Send this first:\n${body.firstMessage}`;
    } else if (positionals[0] === 'approve-art') {
      if (agentToken) throw Object.assign(new Error('Only the user can approve art. Ask them to press Approve on the art card.'), { code: 'FORBIDDEN' });
      if (values.credits === undefined) throw new Error(`--credits required.\n${GAME_PLAN_USAGE}`);
      const credits = creditsFlag('--credits', values.credits);
      if (parseArtApprovalCredits(credits) === null) throw Object.assign(new Error('--credits must be above 0.'), { code: 'BAD_REQUEST' });
      const approveBody: ApproveArtRequest = { credits };
      const body = await call<ArtBudgetResponse>(base, `${project}/art-budget/approve`, { method: 'POST', headers, body: JSON.stringify(approveBody) });
      result = body;
      line = artBudgetLines(body);
    } else if (topic === 'change' && (verb === 'approve' || verb === 'take-back') && target) {
      onlyTheUser();
      let request: DecideGamePlanChangeRequest = { decision: verb };
      if (verb === 'approve') {
        // The yes is to the change shown here, and the daemon refuses it when a turn has asked for something else since.
        const { view } = await readPlan();
        const at = view?.changes.findIndex(change => change.id === target) ?? -1;
        if (!view || at < 0) throw Object.assign(new Error('No such change in this plan'), { code: 'NOT_FOUND' });
        const { after } = view.changes[at]!;
        if (!json) process.stdout.write(`${[gamePlanFileNotes(view).changes[at]!, ...(after ? [after.text] : [])].map(reviewText).join('\n')}\n`);
        request = { ...request, after };
      }
      const body = await userStep(`changes/${encodeURIComponent(target)}`, request);
      result = body;
      line = viewLines(body.view).join('\n');
    } else if (topic === 'stage' && (verb === 'finish' || verb === 'reopen') && target) {
      const body = await userStep(`stages/${encodeURIComponent(target)}`, { finished: verb === 'finish' });
      result = body;
      line = viewLines(body.view).join('\n');
    } else if (topic === 'file' && (verb === 'accept' || verb === 'restore')) {
      onlyTheUser();
      let request: ResolveGamePlanFileRequest = { resolution: verb };
      if (verb === 'accept') {
        // The yes is to the edit shown here, and the daemon refuses it when the file was edited again.
        const file = await planFileState();
        if (file.status !== 'changed' || !file.hash) throw Object.assign(new Error(fileLines(file)), { code: 'CONFLICT' });
        if (!json) process.stdout.write(`${fileLines(file)}\n`);
        request = { ...request, hash: file.hash };
      }
      const body = await userStep('file', request);
      result = body;
      line = viewLines(body.view).join('\n');
    } else if (topic === 'edit') {
      // PowerShell starts a file with a mark that would sit in the middle of the plan and hide a heading.
      const replace = values['prompt-file'] === undefined ? values.replace : (await recipeCliText(values['prompt-file'])).replace(/^\uFEFF/u, '');
      if (!values.find || replace === undefined) throw new Error(`--find and --replace required.\n${GAME_PLAN_USAGE}`);
      const request: EditGamePlanRequest = { find: values.find, replace };
      const body = await post<EditGamePlanResponse>('edit', request);
      result = body;
      line = fileLines(body.file);
    } else if (topic === 'check') {
      const file = await planFileState();
      result = file;
      line = fileLines(file);
    } else if (positionals.length === 0) {
      const body = await readPlan();
      result = body;
      line = planLines(body);
    } else {
      throw new Error(GAME_PLAN_USAGE);
    }
    process.stdout.write(`${json ? JSON.stringify(result, null, 2) : line}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: string }).code;
    if (json) process.stdout.write(`${JSON.stringify({ error: { message, ...(code ? { code } : {}) } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
