/**
 * What an agent hears about the other chats of the game. All of them change one folder, in turns
 * (`ChatRunStatusResponse.waitsFor`), and its own session remembers the files as it last saw them.
 * It goes with the message, per turn and outside the cached prefix.
 */
export interface OtherChatWork {
  /** The title of the chat, null while it has none. */
  title: string | null;
  /** What the user asked there, in their own words and shortened. Empty when nobody can say. */
  request: string;
  /** What that turn wrote, relative to the game's folder. Without the plan, which the app keeps. */
  files: string[];
  /** It is still at it. */
  underWay?: true;
}

/** A game's art can be hundreds of files, and the agent can look in the folder itself. */
const FILES_MAX = 20;

const listed = (files: readonly string[]): string => files.slice(0, FILES_MAX).map(file => `\`${file}\``).join(', ')
  + (files.length > FILES_MAX ? ` and ${files.length - FILES_MAX} more` : '');

function described({ title, request, files }: OtherChatWork): string {
  const name = title ? `"${title}"` : 'A chat without a title';
  return `- ${name}${request ? `, where the user asked: "${request}"` : ''}. ${files.length ? `Changed: ${listed(files)}.` : 'It has reported no changed file yet.'}`;
}

/** Empty when no other chat has changed the game since this one last had a turn. */
export function renderOtherChatsTurnNote(work: readonly OtherChatWork[]): string {
  const done = work.filter(({ underWay }) => !underWay), now = work.filter(({ underWay }) => underWay);
  if (!work.length) return '';
  return [
    '## Other chats of this game',
    ...(done.length ? [
      'They changed the same game since your last turn here, or while this message waited:',
      ...done.map(described),
      'Read those files again before you build on what you remember of them, and keep what these chats made unless the user asks for something else here.',
    ] : []),
    ...(now.length ? [
      'Changing it while you answer:',
      ...now.map(described),
      'That work is not finished, so what you read there can be different a minute later. Say so where your answer depends on it.',
    ] : []),
  ].join('\n');
}
