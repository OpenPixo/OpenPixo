import { expect, it } from 'vitest';
import type { PersistedAgentEvent } from '@openpixo/contracts';
import { closingWords } from '../../../src/runtime/chat/closing-words';

const text = (value: string): PersistedAgentEvent => ({ kind: 'text', text: value });
const step: PersistedAgentEvent[] = [
  { kind: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } }, { kind: 'tool_result', toolUseId: 't', content: 'ok', isError: false },
];

it.each<[string, string, PersistedAgentEvent[] | undefined, string]>([
  ['what follows the last step', 'First I look. All **done**.', [text('First I look. '), ...step, text('All **done**.')], 'All done.'],
  ['what follows the mark that ends the work', 'x', [...step, text('Checking once more.<pixo-done key="a7f3c91ed2b40561"/>\n\n## The map scrolls\n- See [notes](notes.md)')], 'The map scrolls See notes'],
  ['nothing of a card', 'x', [...step, text('Ready.\n<pixo-card kind="x">{"a":1}</pixo-card>')], 'Ready.'],
  ['the reply itself when nothing was done', 'Hello there', undefined, 'Hello there'],
  ['nothing when the turn ended on a step', 'First I look.', [text('First I look.'), ...step], ''],
])('quotes %s', (_what, content, events, words) => {
  expect(closingWords({ content, events })).toBe(words);
});
