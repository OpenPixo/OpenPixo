import { PRODUCT_NAME } from '../product.js';

const HEADING = '## context warning';
const ADVICE = 'Keep this turn compact: summarize prior tool output, read large references from temp files, and quote only task-relevant lines.';

/** What the web app puts before the transcript when earlier runs of this conversation used a lot of context. */
export function renderPriorRunContextWarning(notes: readonly string[]): string {
  return [HEADING, `${PRODUCT_NAME} detected ${notes.join(', ')}.`, ADVICE].join('\n');
}

/** The transcript without that warning. Only one the web app wrote at its very start goes, never the same words further down. */
export function withoutPriorRunContextWarning(transcript: string): string {
  const [heading, detected, advice, blank, ...rest] = transcript.split('\n');
  return heading === HEADING && detected!.startsWith(`${PRODUCT_NAME} detected `) && advice === ADVICE && blank === '' ? rest.join('\n') : transcript;
}
