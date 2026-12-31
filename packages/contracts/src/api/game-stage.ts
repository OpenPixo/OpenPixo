// A new game's next build stage in a fresh conversation of the same project.
//
// By the build stages a new game's conversation holds 160-230k tokens of planning
// and art iteration, and every request re-sends it. A fresh conversation of the
// same project already receives the approved plan (`metadata.gamePlan.approvedPlan`)
// and the project notes. The new conversation opens with a user message that names the
// stage, written here so the UI and `pixo game plan next-stage` send the same words.
//
// How far each stage has come is in the daemon's record of the plan (`game-plan-record.ts`),
// which reads the label and the completion line of each building turn's reply when the turn
// ends. An approved plan without numbered stages has no record: there the newest label in
// the conversation still says which stage comes next.
import type { QuestionForm } from '../artifacts/question-form.js';
import { withoutHostMarkers } from './game-plan-reply.js';
import type { Conversation } from './projects.js';

/** The most stages a plan has; a larger number in a label is not a stage label. */
export const GAME_STAGE_MAX = 12;

/** A build reply's stage label, `阶段 2 / 共 4：…` or `Stage 2 of 4: …`. */
export interface GameStageLabel {
  stage: number;
  total: number;
  /** The language the label was written in, which the next stage's first message follows. */
  locale: 'zh-CN' | 'en';
}

// Only at the very start of the reply, after markdown heading or emphasis marks: the
// approved plan itself lists "阶段 1 / 共 3：…" further down, and is not stage 1 built.
const OPENING = String.raw`^\s*(?:#{1,6}\s*)?(?:\*\*|__|\*|_)?\s*`;
const ZH_LABEL = new RegExp(`${OPENING}阶段\\s*(\\d{1,2})\\s*[/／]\\s*(?:共\\s*)?(\\d{1,2})\\s*(?:个阶段)?\\s*[：:]`, 'u');
const EN_LABEL = new RegExp(`${OPENING}stage\\s+(\\d{1,2})\\s*(?:of|\\/)\\s*(\\d{1,2})\\s*[：:]`, 'iu');
/** The reply's last line. Its words are fixed; marks of emphasis and a missing full stop do not matter. */
const COMPLETION = /\n[*_]{0,3}(?:stage complete|阶段完成)[.。]?[*_]{0,3}[.。]?$/iu;

/**
 * The stage label a build reply opens with (`renderApprovedPlanBlock`), or null.
 * Markdown heading and emphasis marks before it are ignored; a label anywhere
 * else in the reply, such as the stage list of the plan, does not count.
 */
export function parseGameStageLabel(text: string | null | undefined): GameStageLabel | null {
  if (!text) return null;
  const opening = withoutHostMarkers(text).trimStart().replace(/^(?:hello|hi|hey|你好|您好|大家好)[!,，！.。]?\s+/iu, '');
  const zh = ZH_LABEL.exec(opening);
  const match = zh ?? EN_LABEL.exec(opening);
  if (!match) return null;
  const stage = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isInteger(stage) || !Number.isInteger(total) || stage < 1 || total < stage || total > GAME_STAGE_MAX) return null;
  return { stage, total, locale: match === zh ? 'zh-CN' : 'en' };
}

/** Explicit handoff signal. A stage heading can also appear on an unfinished turn. */
export function finishedGameStage(text?: string | null): GameStageLabel | null {
  if (!text) return null;
  const body = withoutHostMarkers(text).replace(/<question-form\b[^>]*>[\s\S]*?<\/question-form>\s*$/iu, '').trimEnd();
  return COMPLETION.test(body) ? firstGameStageLabel(body) : null;
}

/**
 * The first line of the reply that starts with a stage label. Usually that is the reply's
 * first line. Some runtimes stream progress notes into the same reply ahead of the report:
 * Antigravity joins its "Waiting for …" messages and the final report into one text, so the
 * label follows them, after a blank line or none (Ricochet Dungeon, 2026-12-16). Those
 * notes carry no label. A label further down, such as the next stage named in the
 * summary, does not count. In a reply without the completion line it can be the plan's list
 * of stages, so there the caller has to know that a stage was worked on.
 */
export function firstGameStageLabel(text: string | null | undefined): GameStageLabel | null {
  for (const line of (text ?? '').split(/\r?\n/u)) {
    const label = parseGameStageLabel(line);
    if (label) return label;
  }
  return null;
}

/** The stage the next conversation builds, or null when the label was the last stage. */
export interface NextGameStage {
  stage: number;
  /** Null when no stage has been built yet and the plan's count is not known here. */
  total: number | null;
  locale: 'zh-CN' | 'en';
}

/**
 * The stage after the newest labelled reply; stage 1 when nothing has been built
 * yet (the plan was just approved); null after the last stage.
 */
export function nextGameStage(latest: GameStageLabel | null, fallbackLocale: string | null | undefined): NextGameStage | null {
  if (!latest) return { stage: 1, total: null, locale: stageLocale(fallbackLocale) };
  if (latest.stage >= latest.total) return null;
  return { stage: latest.stage + 1, total: latest.total, locale: latest.locale };
}

function stageLocale(locale: string | null | undefined): 'zh-CN' | 'en' {
  return locale?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

/** How every message written by `renderNextStageKickoff` starts. */
export const NEXT_STAGE_KICKOFF_OPENINGS = ['在这个新对话里继续：', 'Continuing in this new conversation: '] as const;

/** The new conversation's first message, word for word. */
export function renderNextStageKickoff(next: NextGameStage): string {
  const { stage, total } = next;
  if (next.locale === 'zh-CN') {
    const label = total ? `阶段 ${stage} / 共 ${total}` : `阶段 ${stage}`;
    const done = stage > 1 ? `阶段 1${stage > 2 ? `–${stage - 1}` : ''} 已经做完并确认。` : '计划已经批准。';
    return `${NEXT_STAGE_KICKOFF_OPENINGS[0]}${done}请按已批准的计划制作${label}。`;
  }
  const label = total ? `stage ${stage} of ${total}` : `stage ${stage}`;
  const done = stage > 1 ? `Stage${stage > 2 ? `s 1–${stage - 1} are` : ' 1 is'} built and confirmed.` : 'The plan is approved.';
  return `${NEXT_STAGE_KICKOFF_OPENINGS[1]}${done} Build ${label} of the approved plan.`;
}

/** The stage such a message asks for, and what the user wrote below it. Null for any other message, a fresh look included. */
export function nextStageKickoffIn(message: string | null | undefined): Pick<NextGameStage, 'stage' | 'total'> & { note: string } | null {
  const opening = NEXT_STAGE_KICKOFF_OPENINGS.find((words) => message?.startsWith(words));
  if (!opening) return null;
  const asked = /(?:请按已批准的计划制作阶段 (\d+)(?: \/ 共 (\d+))?。|Build stage (\d+)(?: of (\d+))? of the approved plan\.)/u.exec(message!);
  if (!asked) return null;
  return { stage: Number(asked[1] ?? asked[3]), total: Number(asked[2] ?? asked[4]) || null, note: message!.slice(asked.index + asked[0].length).trim() };
}

const FRESH_LOOK_WORDS = ['现在请用新的眼光看一遍', 'Now look at it with fresh eyes'] as const;

/**
 * The first message of the conversation in which a fresh agent looks at a stage that was just built.
 * Builders wrote down what their screens still lacked, called the stage complete all the same and offered to
 * polish it, and no rule against that helped (ten builds in a row). Someone who has not built the game sees the
 * whole screen again: it took the camp of 2026-12-31 from "nearly" to its picture, without a new image.
 * It asks for what was lost, never for a copy: a picture is not always playable.
 * How a round plays belongs to it: a builder saw in its own picture of a round that all eight treasures were home
 * in 33 seconds with the water far below, and put that off for a later stage (2026-12-31).
 */
export function renderFreshLookKickoff({ stage, total, locale }: NextGameStage): string {
  if (locale === 'zh-CN') {
    return `${NEXT_STAGE_KICKOFF_OPENINGS[0]}阶段 ${stage}${total ? ` / 共 ${total}` : ''} 已经做好，可以玩了。${FRESH_LOOK_WORDS[0]}：玩到每一个有图片的界面，把整个画面和它的图片并排、同样大小地比较。游戏里丢了什么：哪里变得简陋、坏了、缺了、被挡住或者看不清？先修最明显的，一直修到画这些图的人一眼看去不觉得少了什么。比图片更好玩、更清楚的地方，还有计划里特意改的地方，都保留。再从头到尾完整玩一次这个阶段，像一个熟悉游戏、想玩到最好的人那样玩，然后看这一整局的图（\`pixo game playtest --fast\`）。从头到最后一刻，这一局给了计划答应的感觉吗？没给，就和画面坏了一样严重：危险从来不靠近，怎么选都一样，有一段时间没事可做也没什么可盼。现在就修，不要留到后面的阶段。计划要挑战的，会玩的人还是能赢，但要靠自己挣来；计划要轻松的，就一直轻松。同样的一局再玩一遍，最后告诉我玩起来哪里不一样了。尽量用已有的素材；确实需要新图片时，最后告诉我是哪些。`;
  }
  return `${NEXT_STAGE_KICKOFF_OPENINGS[1]}Stage ${stage}${total ? ` of ${total}` : ''} is built and can be played. ${FRESH_LOOK_WORDS[1]}. Play up to every screen that has a picture and lay the whole screen beside its picture, at the same size. What did the game lose: what is plainer, broken, missing, hidden or hard to read? Repair the biggest losses first and go on until whoever drew the pictures would miss nothing at a glance. Keep what plays or reads better than the picture, and what the plan changed on purpose. Then play the stage once from its start to its end, as somebody who knows the game and wants to get the most out of it, and look at the picture of that whole round (\`pixo game playtest --fast\`). Does the round give the feeling the plan promises, up to its last moment? Where it does not, that is as big a loss as a broken screen: a danger that never comes near, a choice that changes nothing, a stretch with nothing to do and nothing to look forward to. Repair it now, not in a later stage. Where the plan promises a challenge, a good player still wins but has to earn it; where it promises calm, it stays calm. Play the same round again, and tell me at the end what plays differently. Work with the art that is there. If something really needs new images, tell me at the end which ones.`;
}

/** Whether the app wrote this message to have a stage laid beside its pictures. Nobody typed it, so the chat says what it is. */
export function isFreshLookKickoff(message: string | null | undefined): boolean {
  return NEXT_STAGE_KICKOFF_OPENINGS.some((opening, i) => message?.startsWith(opening) && message.split('\n', 1)[0]!.includes(FRESH_LOOK_WORDS[i]!));
}

/** The stage a fresh look is about, as its first message names it. Null for any other message. */
export function freshLookStage(message: string | null | undefined): Pick<NextGameStage, 'stage' | 'total'> | null {
  if (!isFreshLookKickoff(message)) return null;
  const named = /(?:阶段|Stage)\s*(\d+)(?:\s*(?:\/\s*共|of)\s*(\d+))?/u.exec(message!);
  return named ? { stage: Number(named[1]), total: named[2] ? Number(named[2]) : null } : null;
}

/** The stage a message the app wrote for a new conversation is about, whatever the user added below it. */
export function kickoffStage(message: string | null | undefined, total: number): number | null {
  const look = freshLookStage(message);
  if (look) return look.total === total ? look.stage : null;
  for (let stage = 1; stage <= total; stage += 1) {
    for (const locale of ['en', 'zh-CN'] as const) {
      if (message?.startsWith(renderNextStageKickoff({ stage, total, locale }))) return stage;
    }
  }
  return null;
}

/** The option value that goes on to the next stage, in the question a stage ends with. */
export const NEXT_STAGE_ANSWER = 'next-stage';

const GO_ON = /^\s*(?:继续|开始|进入|直接|接着|go on|continue|start|proceed|move on|build|next)/iu;
const NEXT_IN_WORDS = /下一(?:个)?阶段|next stage/iu;
const STAGE_NUMBERS = /(?:阶段|stage)\s*(\d{1,2})/giu;

/** An agent that gave the option a value of its own still says which stage it goes on to (`继续做阶段 2：…`). */
function labelGoesOn(label: string, stage: number | null): boolean {
  if (!GO_ON.test(label)) return false;
  const named = [...label.matchAll(STAGE_NUMBERS)].map((match) => Number(match[1]));
  return named.length ? named.every((number) => number === (stage ?? named[0])) : NEXT_IN_WORDS.test(label);
}

const goesOnTo = (option: { value: string; label: string }, next: NextGameStage | null) =>
  option.value === NEXT_STAGE_ANSWER || labelGoesOn(option.label, next?.stage ?? null);

/** Whether the question has a choice that goes on to `next`, or to any stage while that is not known. */
export function offersNextStage(form: Pick<QuestionForm, 'questions'>, next: NextGameStage | null): boolean {
  return form.questions.some((question) => question.options?.some((option) => goesOnTo(option, next)) ?? false);
}

/**
 * Whether the answer to the question at the end of a stage goes on to `next`, with what the user
 * wrote beside that choice as text for the next stage's first message. Null for any other answer:
 * it is about the stage that was just built and stays in its conversation. With `next` null the
 * plan has not said yet which stage that is: any one the answer goes on to counts.
 */
export function nextStageAnswer(form: Pick<QuestionForm, 'questions'>, answers: Record<string, string | string[]>, next: NextGameStage | null): { note: string } | null {
  let goesOn = false;
  const beside: string[] = [];
  for (const question of form.questions) {
    const given = answers[question.id], values = (Array.isArray(given) ? given : [given ?? '']).map((value) => value.trim()).filter(Boolean);
    if (!values.length) continue;
    const chosen = values.map((value) => question.options?.find((option) => option.value === value || option.label === value));
    if (values.length === 1 && chosen[0] && goesOnTo(chosen[0], next)) goesOn = true;
    else beside.push(`${question.label} ${values.map((value, index) => chosen[index]?.label ?? value).join(', ')}`);
  }
  return goesOn ? { note: beside.join('\n') } : null;
}

/** The new conversation's title in the list. */
export function nextStageConversationTitle(next: NextGameStage): string {
  if (next.locale === 'zh-CN') return next.total ? `阶段 ${next.stage} / 共 ${next.total}` : `阶段 ${next.stage}`;
  return next.total ? `Stage ${next.stage} of ${next.total}` : `Stage ${next.stage}`;
}

export function freshLookConversationTitle(next: NextGameStage): string {
  return next.locale === 'zh-CN' ? `阶段 ${next.stage}：和图片对一遍` : `Stage ${next.stage}: beside its pictures`;
}

/** POST /api/projects/:id/game-plan/next-stage-conversation. */
export interface StartNextStageConversationRequest {
  /**
   * The conversation the user goes on from. Which stage comes next is in the daemon's record of
   * the plan; this conversation's last label and completion line say it only for a plan without
   * numbered stages.
   */
  fromConversationId: string;
  /** Language of the first message when no stage has a label yet; the UI locale. */
  locale?: string;
  /** Instead of the next stage: a fresh agent lays the stage that was just built beside its pictures. Once for each stage (`GameStageView.look`). */
  look?: true;
}

export interface StartNextStageConversationResponse {
  conversation: Conversation;
  /** Send this as the new conversation's first message. */
  firstMessage: string;
  stage: number;
  total: number | null;
}
