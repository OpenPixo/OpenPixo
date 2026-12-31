import { Button } from '@openpixo/components';
import { gameEnlargedNames, type GameEnlargedReport, type GameEnlargedThing, type GameShippingNote } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { queueProjectComposerPrefill } from '../../state/composer-prefill';
import summary from './GameSummaryRow.module.css';

interface Noticed { notes?: GameShippingNote[]; enlarged?: GameEnlargedReport }

/** What players of the finished game would notice, though every step of the check passed. */
export function ShippingNotes({ projectId, notes, enlarged }: Noticed & { projectId: string }) {
  const t = useT();
  const texts = noticedTexts(t, { notes, enlarged });
  return texts.length ? <div data-testid="game-verify-shipping">
    <p>{t('gameVerify.shipping')}</p>
    <ul>{texts.map(text => <li key={text}>{text}</li>)}</ul>
    <Button size="sm" variant="secondary" onClick={() => queueProjectComposerPrefill(projectId,
      t('gameVerify.shipping.prompt', { list: texts.map(text => `- ${text}`).join('\n') }))}>{t('gameVerify.shipping.ask')}</Button>
  </div> : null;
}

/** Beside 通过 in the closed row, where nobody would look for more. */
export function ShippingNotesPill(noticed: Noticed) {
  const t = useT();
  const count = noticedTexts(t, noticed).length;
  return count ? <span className={summary.pill}>{count === 1 ? t('gameVerify.shipping.one') : t('gameVerify.shipping.count', { count })}</span> : null;
}

const noticedTexts = (t: ReturnType<typeof useT>, { notes = [], enlarged }: Noticed): string[] =>
  [...enlarged ? enlargedTexts(t, enlarged) : [], ...notes.flatMap(note => shippingNoteTexts(t, note))];

/** What the button beside the preview does to the running game: what is gone, and what is in the wrong place or size. */
function enlargedTexts(t: ReturnType<typeof useT>, { screens }: GameEnlargedReport): string[] {
  const all = screens.flatMap(({ things }) => things), text = (key: 'gameVerify.shipping.enlargedGone' | 'gameVerify.shipping.enlargedMoved', things: GameEnlargedThing[]) => {
    if (!things.length) return [];
    const { names, more } = gameEnlargedNames(things), list = names.join(t('gameVerify.listSeparator'));
    return [t(key, { names: more ? t('gameVerify.shipping.more', { names: list, count: more }) : list })];
  };
  return [...text('gameVerify.shipping.enlargedGone', all.filter(({ kind }) => kind === 'gone')), ...text('gameVerify.shipping.enlargedMoved', all.filter(({ kind }) => kind !== 'gone'))];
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
