import type { GameShippingNote } from '@openpixo/contracts';
import { useT } from '../../i18n';

/** What players of the finished game would notice, though every step of the check passed. */
export function ShippingNotes({ notes }: { notes?: GameShippingNote[] }) {
  const t = useT();
  return notes?.length ? <div data-testid="game-verify-shipping">
    <p>{t('gameVerify.shipping')}</p>
    <ul>{notes.flatMap(note => shippingNoteTexts(t, note)).map(text => <li key={text}>{text}</li>)}</ul>
  </div> : null;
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
