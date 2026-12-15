import type { RecipeRun } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { codexImageReasonKey } from '../../media/codex-image-errors';
import { studioCopy } from './copy';

/** A ready batch may contain both delivered results and failed candidates. */
export function PartialBatch({ run, className }: { run: RecipeRun; className: string | undefined }) {
  const { t } = useI18n();
  if (run.status !== 'ready') return null;
  const failed = run.candidates.filter(candidate => candidate.error).length;
  if (!failed || failed === run.candidates.length) return null;
  return <p role="status" className={className}>{t('studio.partialBatch', { failed, total: run.candidates.length })}</p>;
}

export function RecipeFailure({ error, errorCode, errorReason }: { error: string; errorCode?: string | undefined; errorReason?: string | undefined }) {
  const { locale, t } = useI18n();
  const code = errorCode ?? errorReason;
  const codex = code?.startsWith('CODEX_');
  return <>
    <span>{codex ? t(codexImageReasonKey(code)) : studioCopy(locale).error}</span>
    {!codex && <details><summary>{t('game.errorDetails')}</summary><pre>{error}</pre></details>}
  </>;
}
