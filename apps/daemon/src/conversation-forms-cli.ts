import {
  PRODUCT_CLI_NAME,
  formatFormAnswers,
  formOptionValueForLabel,
  keepLastQuestionForms,
  splitOnQuestionForms,
  type FormQuestion,
  type QuestionForm,
} from '@openpixo/contracts';

/**
 * `pixo conversation messages` and `pixo chat answer`: read a conversation as the
 * chat shows it, and answer the `<question-form>` its newest reply asks, with the
 * same parser and the same answer text as the chat (`splitOnQuestionForms`,
 * `formatFormAnswers` in `@openpixo/contracts`). Both use the endpoints the chat
 * uses: `GET …/conversations/:cid/messages` and `POST /api/runs`.
 */

export const CONVERSATION_MESSAGES_USAGE =
  `${PRODUCT_CLI_NAME} conversation messages <conversationId> --project <id> [--last <n>] [--json]`;
export const CHAT_ANSWER_USAGE =
  `${PRODUCT_CLI_NAME} chat answer --project <id> --conversation <cid> [--form <id>] [--pick recommended|first]\n` +
  `                    [--answer <questionId>=<option label or value>]... [--answers-json <json>]\n` +
  `                    [--agent <id>] [--model <id>] [--dry-run] [--follow] [--json]`;

export interface ListedMessage {
  id: string;
  role: string;
  content: string;
  runId?: string | null;
  runStatus?: string | null;
  createdAt?: number;
  startedAt?: number;
  endedAt?: number;
}

/** A message as the CLI prints it: no run events, and the forms an agent reply shows. */
export interface MessageView {
  id: string;
  role: string;
  content: string;
  runId: string | null;
  runStatus: string | null;
  createdAt: number | null;
  questionForms?: QuestionForm[];
}

async function json<T>(response: Response, what: string): Promise<T> {
  const body = await response.json().catch(() => null) as T & { error?: { message?: string } | string } | null;
  if (!response.ok) {
    const error = body?.error;
    const message = typeof error === 'string' ? error : error?.message;
    throw new Error(`${what} failed (${response.status})${message ? `: ${message}` : ''}`);
  }
  return body as T;
}

/** The forms a message renders, exactly as the chat renders them. */
export function questionFormsIn(content: string): QuestionForm[] {
  const forms: QuestionForm[] = [];
  for (const segment of splitOnQuestionForms(keepLastQuestionForms([content])[0]!)) if (segment.kind === 'form') forms.push(segment.form);
  return forms;
}

export function messageView(message: ListedMessage): MessageView {
  const forms = message.role === 'assistant' ? questionFormsIn(message.content) : [];
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    runId: message.runId ?? null,
    runStatus: message.runStatus ?? null,
    createdAt: message.createdAt ?? null,
    ...(forms.length > 0 ? { questionForms: forms } : {}),
  };
}

export async function listConversationMessages(input: {
  base: string;
  projectId: string;
  conversationId: string;
  fetchImpl?: typeof fetch;
}): Promise<MessageView[]> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const url = `${input.base}/api/projects/${encodeURIComponent(input.projectId)}/conversations/${encodeURIComponent(input.conversationId)}/messages`;
  const listed = await json<{ messages: ListedMessage[] }>(await fetchImpl(url), 'Reading the conversation');
  return listed.messages.map(messageView);
}

export function renderMessages(messages: readonly MessageView[]): string {
  return messages.map((message) => {
    const status = message.runStatus ? ` · ${message.runStatus}` : '';
    const forms = message.questionForms?.length ? ` · asks ${message.questionForms.map((form) => form.id).join(', ')}` : '';
    return `── ${message.role} · ${message.id}${status}${forms}\n${message.content.trim()}`;
  }).join('\n\n');
}

export type AnswerPick = 'recommended' | 'first';

/** Matches the "(recommended)" mark the game prompt asks agents to put on the option they recommend. */
const RECOMMENDED_MARK = /\((?:recommended)\)|（推荐）|\(推荐\)/i;

function pickedOption(question: FormQuestion, pick: AnswerPick): string | undefined {
  const options = question.options ?? [];
  if (options.length === 0) return undefined;
  const recommended = pick === 'recommended'
    ? options.find((option) => RECOMMENDED_MARK.test(option.label) || RECOMMENDED_MARK.test(option.trailingLabel ?? ''))
    : undefined;
  return (recommended ?? options[0])?.value;
}

export class FormAnswerError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export interface FormAnswerPlan {
  /** The agent reply whose form is answered. */
  messageId: string;
  form: QuestionForm;
  answers: Record<string, string | string[]>;
  /** The user message the chat would send: `[form answers — <id>]` and one line per question. */
  message: string;
}

/**
 * Choose the answers to the newest reply's form and render the message the chat
 * would send. Given answers win (by question id, an option's label or value); a
 * question left over takes the option marked "(recommended)", else the first
 * option (`pick: 'first'` skips the mark), else its default. A required question
 * with nothing to pick is an error instead of a silent skip.
 */
export function planFormAnswer(
  messages: readonly MessageView[],
  options: { formId?: string; pick?: AnswerPick; given?: Record<string, string | string[]> } = {},
): FormAnswerPlan {
  const last = messages.at(-1);
  if (!last || last.role !== 'assistant') {
    throw new FormAnswerError('no-open-form', 'The newest message is not an agent reply, so there is no form waiting for an answer.');
  }
  if (last.runStatus === 'running' || last.runStatus === 'queued') {
    throw new FormAnswerError('run-active', 'The agent is still answering; wait for the run to end first.');
  }
  const forms = last.questionForms ?? [];
  const form = options.formId ? forms.find((candidate) => candidate.id === options.formId) : forms.at(-1);
  if (!form) {
    const shown = forms.map((candidate) => candidate.id).join(', ');
    throw new FormAnswerError('form-not-found', options.formId
      ? `The newest reply has no form "${options.formId}"${shown ? ` (it shows: ${shown})` : ''}.`
      : 'The newest reply asks no question form.');
  }
  const given = options.given ?? {};
  const unknown = Object.keys(given).filter((id) => !form.questions.some((question) => question.id === id));
  if (unknown.length > 0) {
    throw new FormAnswerError('unknown-question', `Form "${form.id}" has no question ${unknown.join(', ')} (questions: ${form.questions.map((q) => q.id).join(', ')}).`);
  }
  const pick = options.pick ?? 'recommended';
  const answers: Record<string, string | string[]> = {};
  const missing: string[] = [];
  for (const question of form.questions) {
    const supplied = given[question.id];
    let value: string | string[] | undefined;
    if (Array.isArray(supplied)) value = supplied.map((item) => formOptionValueForLabel(question, item));
    else if (typeof supplied === 'string') {
      value = question.type === 'checkbox'
        ? supplied.split(',').map((item) => formOptionValueForLabel(question, item.trim())).filter(Boolean)
        : formOptionValueForLabel(question, supplied);
    } else {
      const picked = pickedOption(question, pick);
      value = picked !== undefined ? (question.type === 'checkbox' ? [picked] : picked) : question.defaultValue;
    }
    const empty = value === undefined || (Array.isArray(value) ? value.length === 0 : value.trim() === '');
    if (empty) {
      if (question.required) missing.push(question.id);
      continue;
    }
    answers[question.id] = value!;
  }
  if (missing.length > 0) {
    throw new FormAnswerError('answer-required', `Form "${form.id}" needs an answer for ${missing.join(', ')}; pass --answer <id>=<text>.`);
  }
  return { messageId: last.id, form, answers, message: formatFormAnswers(form, answers) };
}

/** Every `--answer <id>=<value>` (or `--answer=<id>=<value>`) in argv; a repeated id collects a list. */
export function answersFromArgv(argv: readonly string[]): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    let raw: string | undefined;
    if (arg === '--answer') raw = argv[++index];
    else if (arg.startsWith('--answer=')) raw = arg.slice('--answer='.length);
    if (raw === undefined) continue;
    const eq = raw.indexOf('=');
    if (eq <= 0) throw new FormAnswerError('bad-answer', `--answer needs <questionId>=<value>, got "${raw}".`);
    const id = raw.slice(0, eq);
    const value = raw.slice(eq + 1);
    const previous = out[id];
    out[id] = previous === undefined ? value : [...(Array.isArray(previous) ? previous : [previous]), value];
  }
  return out;
}

export function answersFromJson(raw: string): Record<string, string | string[]> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch (error) {
    throw new FormAnswerError('bad-answer', `--answers-json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FormAnswerError('bad-answer', '--answers-json must be an object of questionId → answer.');
  }
  const out: Record<string, string | string[]> = {};
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[id] = String(value);
    else if (Array.isArray(value)) out[id] = value.map(String);
    else throw new FormAnswerError('bad-answer', `--answers-json: "${id}" must be a string or a list of strings.`);
  }
  return out;
}

export async function startFormAnswerRun(input: {
  base: string;
  projectId: string;
  conversationId: string;
  plan: FormAnswerPlan;
  agentId?: string | undefined;
  model?: string | undefined;
  fetchImpl?: typeof fetch;
}): Promise<{ runId: string }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  return await json<{ runId: string }>(await fetchImpl(`${input.base}/api/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      projectId: input.projectId,
      conversationId: input.conversationId,
      message: input.plan.message,
      currentPrompt: input.plan.message,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.model ? { model: input.model } : {}),
    }),
  }), 'Sending the answer');
}
