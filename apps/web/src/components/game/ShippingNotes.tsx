import { Button } from '@openpixo/components';
import type { GameShippingNote } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { queueProjectComposerPrefill } from '../../state/composer-prefill';
import summary from './GameSummaryRow.module.css';

/** What players of the finished game would notice, though every step of the check passed. */
export function ShippingNotes({ projectId, notes = [] }: { projectId: string; notes?: GameShippingNote[] }) {
  const t = useT();
  const texts = notes.flatMap(note => shippingNoteTexts(t, note));
  return texts.length ? <div data-testid="game-verify-shipping">
    <p>{t('gameVerify.shipping')}</p>
    <ul>{texts.map(text => <li key={text}>{text}</li>)}</ul>
    <Button size="sm" variant="secondary" onClick={() => queueProjectComposerPrefill(projectId,
      t('gameVerify.shipping.prompt', { list: texts.map(text => `- ${text}`).join('\n') }))}>{t('gameVerify.shipping.ask')}</Button>
  </div> : null;
}

/** Beside 通过 in the closed row, where nobody would look for more. */
export function ShippingNotesPill({ notes = [] }: { notes?: GameShippingNote[] }) {
  const t = useT();
  const count = notes.flatMap(note => shippingNoteTexts(t, note)).length;
  return count ? <span className={summary.pill}>{t('gameVerify.shipping.count', { count })}</span> : null;
}

/** One note in the user's language. Which setting or file it comes from is for the agent, who gets that from the CLI. */
function shippingNoteTexts(t: ReturnType<typeof useT>, note: GameShippingNote): string[] {
  switch (note.kind) {
    case 'window': return [
      ...(note.cutOff ? [t('gameVerify.shipping.cutOff', { screen: note.cutOff.screen.join('×'), percent: note.cutOff.percent })] : []),
      ...(note.small ? [t(note.setting === 'off' ? 'gameVerify.shipping.unscaled' : 'gameVerify.shipping.small', { screen: note.small.screen.join('×'), percent: note.small.percent })] : []),
    ];
    case 'uncut-sheets': return [t('gameVerify.shipping.sheets', { count: note.count, size: note.megabytes })];
    case 'working-files': return [t('gameVerify.shipping.workingFiles', { count: note.count, path: note.examples[0]!.path })];
  }
}
