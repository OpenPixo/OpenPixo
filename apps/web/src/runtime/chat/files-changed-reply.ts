import type { useT } from '../../i18n';
import type { AgentEvent } from '../../types';

const NAMED_FILES = 3;

/**
 * A turn that changed files and ended without a word gets its closing text from the daemon, in
 * English and right after a diagnostic with the file names. The chat says the same in the user's
 * language.
 */
export function localizeFilesChangedReply(events: AgentEvent[], t: ReturnType<typeof useT>): AgentEvent[] {
  const at = events.findIndex((event) => event.kind === 'diagnostic' && event.name === 'filesystem_empty_answer_autofilled');
  const facts = events[at];
  if (facts?.kind !== 'diagnostic' || !facts.files?.length || events[at + 1]?.kind !== 'text') return events;
  const total = Math.max(facts.fileCount ?? 0, facts.files.length);
  const files = facts.files.slice(0, NAMED_FILES).map((file) => `\`${file}\``).join(t('assistant.filesChangedSeparator'));
  const text = total > NAMED_FILES
    ? t('assistant.filesChangedMany', { files, total })
    : t('assistant.filesChanged', { files });
  return events.map((event, index) => (index === at + 1 ? { kind: 'text', text } : event));
}
