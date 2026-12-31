/**
 * What the app writes to the AI in the user's name when they press a button. Two things about it are the user's:
 * the language, which is that of the conversation and not of the window, and how it stands in the chat. There it
 * shows as the button they pressed, in the window's language, with the words sent one click away. People read
 * "Continuing in this new conversation: The plan is approved…" as something they were supposed to have typed.
 */
import { nextStageKickoffIn, parseFormAnswersHeader, writtenLanguage } from '@openpixo/contracts';
import { tForLanguageTag, tInEveryLocale } from '../../i18n/translate';
import type { Dict } from '../../i18n/types';
import type { ChatMessage } from '../../types';

type Translate = (key: keyof Dict, vars?: Record<string, string | number>) => string;

/** Each message the app sends, and the button that sends it. */
const ASKS = [
  ['chat.gamePlan.fixMessage', 'chat.gamePlan.fix'],
  ['chat.gamePlan.askAgainMessage', 'chat.gamePlan.askAgain'],
  ['chat.gamePlan.startMessage', 'chat.gamePlan.approve'],
  ['chat.nextStage.startHereMessage', 'chat.nextStage.startHere'],
  ['chat.nextStage.askReplay', 'chat.nextStage.finish'],
  ['chat.nextStage.askCompare', 'chat.nextStage.finish'],
  ['chat.nextStage.askCompareStale', 'chat.nextStage.finish'],
  ['chat.nextStage.askRecord', 'chat.nextStage.finish'],
  ['chat.nextStage.askLacks', 'chat.nextStage.makeLacks'],
  ['chat.nextStage.askUnseen', 'chat.nextStage.makeSeen'],
  ['chat.freshLook.playMessage', 'chat.freshLook.play'],
  ['assistant.cutShortOutputMessage', 'assistant.continueCutShort'],
  ['assistant.cutShortStepsMessage', 'assistant.continueCutShort'],
  ['assistant.continueRemainingMessage', 'assistant.continueRemaining'],
  ['chat.resumeRunMessage', 'chat.resumeRunCta'],
] as const satisfies ReadonlyArray<readonly [keyof Dict, keyof Dict]>;

/** This much of a message tells it apart from anything a person types. An undo point keeps little more. */
const TELLING_CHARS = 60;

let patterns: Array<{ pattern: RegExp; title: keyof Dict }> | null = null;

function askPatterns() {
  patterns ??= ASKS.flatMap(([message, title]) => tInEveryLocale(message).map((text) => {
    const parts = text.split(/(\{\w+\})/u);
    let pattern = '', length = 0;
    for (const part of parts) {
      if (length >= TELLING_CHARS) break;
      const name = /^\{(\w+)\}$/u.exec(part)?.[1];
      const words = part.slice(0, TELLING_CHARS - length);
      pattern += name ? `(?<${name}>[\\s\\S]*?)` : words.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\s+/gu, '\\s+');
      if (!name) length += words.length;
    }
    return { pattern: new RegExp(`^${pattern}`, 'u'), title };
  }));
  return patterns;
}

export interface AppAsk {
  /** The button the user pressed, in the window's language. */
  title: string;
  /** What the user wrote beside the button, which went out below the app's words. */
  note: string;
}

/** The button behind a message the app wrote, or null for one a person typed. */
export function appAsk(content: string, t: Translate): AppAsk | null {
  const kickoff = nextStageKickoffIn(content);
  if (kickoff) {
    const { stage, total, note } = kickoff;
    return { title: total ? t('chat.nextStage.startHere', { stage, total }) : t('chat.nextStage.startOne', { stage }), note };
  }
  for (const { pattern, title } of askPatterns()) {
    const found = pattern.exec(content.trimStart());
    if (found) return { title: t(title, found.groups), note: '' };
  }
  return null;
}

/** Whether the user already asked for a round of the AI's own (`chat.freshLook.play`) with this message. */
export function asksForRound(content: string, t: Translate): boolean {
  return appAsk(content, t)?.title === t('chat.freshLook.play');
}

/** A user message in a few words, for a list of them: the button pressed, or what was answered to a question. */
export function userMessageTitle(content: string, t: Translate): string {
  const text = content.trim();
  const ask = appAsk(text, t);
  if (ask) return ask.note ? `${ask.title}: ${ask.note}` : ask.title;
  // An undo point keeps its message on one line, so the header is not on a line of its own there.
  const answers = parseFormAnswersHeader(text)?.body ?? /^\[form answers[^\]]*\]\s+(-\s[\s\S]*)$/iu.exec(text)?.[1];
  if (!answers?.trim()) return text;
  return answers.replace(/\s*\[(?:value|foundation): [^\]]*(?:\]|$)/gu, '').replace(/\?:/gu, '?').replace(/？[:：]/gu, '？')
    .replace(/(^|\s)-\s/gu, (_dash, before: string) => (before ? ' · ' : '')).replace(/\s+/gu, ' ').trim();
}

/** The language a conversation is held in: that of the last reply long enough to tell. Null before there is one. */
export function conversationLanguage(messages: readonly Pick<ChatMessage, 'role' | 'content'>[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    const language = message.role === 'assistant' ? writtenLanguage(message.content) : null;
    if (language) return language;
  }
  return null;
}

/** `t` for what goes to the AI in the user's name: in the language of the conversation, or else of the window. */
export function translateForAsk(messages: readonly Pick<ChatMessage, 'role' | 'content'>[], t: Translate): Translate {
  return tForLanguageTag(conversationLanguage(messages) ?? undefined) ?? t;
}
