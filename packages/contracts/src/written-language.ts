/**
 * The language a text is written in, as far as the app has words in it: Chinese or English. Null for any
 * other language, and for a text too short to tell. Code, file names and links are not counted: a Chinese
 * reply about a game is full of them.
 *
 * What the app writes in the user's name goes out in the language of the conversation, not of the window.
 * A repair button in a Chinese window once wrote Chinese for somebody who wrote English, and the AI
 * answered in Chinese from then on.
 */
export function writtenLanguage(text: string | null | undefined): 'zh-CN' | 'en' | null {
  if (!text) return null;
  const prose = text
    .replace(/```[\s\S]*?(?:```|$)/gu, ' ')
    .replace(/`[^`\n]*`/gu, ' ')
    .replace(/\]\([^)\n]*\)/gu, '] ')
    .replace(/<[^>\n]*>/gu, ' ')
    .replace(/[\w.-]*[/\\][\w./\\-]*|\b[\w-]+\.[a-z]\w{0,4}\b/giu, ' ');
  const count = (pattern: RegExp) => prose.match(pattern)?.length ?? 0;
  const han = count(/\p{Script=Han}/gu), words = count(/\p{Script=Latin}{2,}/gu);
  // Letters of the other scripts, in words: Japanese mixes its own with Chinese characters.
  const other = count(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)
    + count(/(?:(?![\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}])\p{L}){2,}/gu);
  const most = Math.max(han, words, other);
  if (most < 2 || most === other) return null;
  return han > words ? 'zh-CN' : 'en';
}
