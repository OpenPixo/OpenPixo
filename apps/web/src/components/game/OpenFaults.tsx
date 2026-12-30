import { Button } from '@openpixo/components';
import type { GameOpenFinding } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { queueProjectComposerPrefill } from '../../state/composer-prefill';
import summary from './GameSummaryRow.module.css';

/** What earlier checks found wrong at a place or on a screen, and no later one has seen repaired. The last check looked elsewhere. */
export function OpenFaults({ projectId, findings = [] }: { projectId: string; findings?: GameOpenFinding[] }) {
  const t = useT();
  const texts = findings.flatMap(({ place, file, faults }) => faults.map(({ kind, count, names }) =>
    t(`gameVerify.open.${kind}`, { place: place ?? file, count, names: names.join(t('gameVerify.listSeparator')) })));
  return texts.length ? <div data-testid="game-verify-open">
    <p>{t('gameVerify.open')}</p>
    <ul>{texts.map(text => <li key={text}>{text}</li>)}</ul>
    <Button size="sm" variant="secondary" onClick={() => queueProjectComposerPrefill(projectId,
      t('gameVerify.open.prompt', { list: texts.map(text => `- ${text}`).join('\n') }))}>{t('gameVerify.open.ask')}</Button>
  </div> : null;
}

/** Beside 通过 in the closed row: the check that passed did not look there. */
export function OpenFaultsPill({ findings = [] }: { findings?: GameOpenFinding[] }) {
  const t = useT();
  return findings.length ? <span className={summary.pill}>{t('gameVerify.open.count', { count: findings.length })}</span> : null;
}
